//! Feed suggestions (#152): the other Feeds a followed Feed's site offers.
//!
//! Same-site discovery only, with the same autodiscovery as Add Feed (`discover.rs`): the
//! site's `<link rel="alternate">` Feeds, else the common Feed paths. Every candidate is
//! validated before it is offered, and Feeds the Library already follows are left out. Requests
//! go only to the host of a Feed the user already follows, and only while the user runs the
//! action (spec: network policy).

use std::collections::HashSet;

use serde::Serialize;
use url::Url;

use crate::assistant::feed_suggestions::{self, FollowedFeed, SiteSuggestion};
use crate::discover;
use crate::fetch::Fetcher;
use crate::{Error, Library, Result};

/// How many candidates one suggestion run validates, so a hostile page can't make us crawl.
const MAX_CANDIDATES: usize = 8;

/// A validated Feed the Library doesn't follow yet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Suggestion {
    pub url: String,
    pub title: String,
}

/// What a suggestion run for one Feed needs from the Library.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SuggestionSource {
    /// The page to look at: the Feed's site URL, else the root of the Feed's own host.
    pub site_url: String,
    /// Every Feed URL in the Library, so followed Feeds are never suggested.
    pub known_urls: Vec<String>,
}

impl Library {
    /// The site to ask for more Feeds, and the Feed URLs the Library already follows.
    pub fn suggestion_source(&self, feed_id: i64) -> Result<SuggestionSource> {
        let conn = self.conn();
        let (url, site_url): (String, Option<String>) = conn
            .query_row(
                "SELECT url, site_url FROM feed WHERE id = ?1",
                [feed_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|e| match e {
                rusqlite::Error::QueryReturnedNoRows => Error::NotFound,
                e => e.into(),
            })?;
        let site_url = site_url
            .as_deref()
            .and_then(discover::normalize_input)
            .or_else(|| {
                // No site URL: the root of the Feed's own host is the next best page.
                Url::parse(&url)
                    .ok()
                    .filter(|u| u.host_str().is_some())
                    .and_then(|u| u.join("/").ok())
            })
            .ok_or_else(|| Error::Feed("this Feed has no website to look at".into()))?;
        let known_urls = conn
            .prepare("SELECT url FROM feed")?
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(SuggestionSource {
            site_url: site_url.to_string(),
            known_urls,
        })
    }
}

/// The same Feed whatever the scheme, `www.` host prefix, trailing slash or fragment:
/// `http://x/feed/` and `https://www.x/feed` are one Feed for suggestions and for finding
/// duplicate Feeds.
pub(crate) fn url_key(url: &str) -> String {
    match Url::parse(url) {
        Ok(u) => {
            let host = u.host_str().unwrap_or_default().to_ascii_lowercase();
            let host = host.strip_prefix("www.").unwrap_or(&host).to_owned();
            let port = u.port().map(|p| format!(":{p}")).unwrap_or_default();
            let query = u.query().map(|q| format!("?{q}")).unwrap_or_default();
            format!("{host}{port}{}{query}", u.path().trim_end_matches('/'))
        }
        // Url::parse rejects some spellings of an otherwise fine Feed URL — a `www.` prefix on
        // an IP-literal host, a bare host without a scheme. Normalize those by hand the same
        // way, so a followed Feed stored under such a spelling is still recognized as followed.
        Err(_) => {
            let trimmed = url.trim();
            let without_fragment = trimmed.split('#').next().unwrap_or(trimmed);
            let (rest, query) = match without_fragment.split_once('?') {
                Some((rest, q)) => (rest, format!("?{q}")),
                None => (without_fragment, String::new()),
            };
            let rest = rest.split_once("://").map_or(rest, |(_, r)| r);
            let (authority, path) = match rest.split_once('/') {
                Some((a, p)) => (a, format!("/{p}")),
                None => (rest, String::new()),
            };
            let host = authority.rsplit('@').next().unwrap_or(authority);
            let host = host.to_ascii_lowercase();
            let host = host.strip_prefix("www.").unwrap_or(&host);
            format!("{host}{}{query}", path.trim_end_matches('/'))
        }
    }
}

/// Looks at `site_url` for Feeds and returns the valid ones not in `known_urls`, in the order the
/// site lists them. Fails only when the site itself can't be read.
pub async fn suggest_feeds(
    fetcher: &Fetcher,
    site_url: &str,
    known_urls: &[String],
) -> Result<Vec<Suggestion>> {
    let start = discover::normalize_input(site_url)
        .ok_or_else(|| Error::Feed("that doesn't look like a web address".into()))?;
    let (final_url, body) = fetcher.fetch_page(start.as_str()).await?;
    let base = Url::parse(&final_url).unwrap_or(start);
    let mut candidates = discover::feed_links(&body, &base);
    if candidates.is_empty() {
        candidates = discover::common_candidates(&base);
    }

    let known: HashSet<String> = known_urls.iter().map(|u| url_key(u)).collect();
    let candidates: Vec<_> = candidates
        .into_iter()
        .filter(|c| !known.contains(&url_key(&c.url)))
        .take(MAX_CANDIDATES)
        .collect();
    let checked =
        futures::future::join_all(candidates.iter().map(|c| fetcher.validate_feed(&c.url))).await;

    let mut seen = HashSet::new();
    let mut suggestions = Vec::new();
    for (candidate, result) in candidates.into_iter().zip(checked) {
        // A candidate that fails or isn't a Feed is simply not offered.
        let Ok(Some(found)) = result else { continue };
        let key = url_key(&found.url);
        // A redirect can land on a followed Feed, or two links on the same Feed.
        if known.contains(&key) || !seen.insert(key) {
            continue;
        }
        suggestions.push(Suggestion {
            url: found.url,
            title: candidate
                .title
                .filter(|t| !t.trim().is_empty())
                .unwrap_or(found.title),
        });
    }
    Ok(suggestions)
}

/// A Feed found on a site the Assistant suggested (#152, phase 2), with the Assistant's reason.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteFeed {
    pub url: String,
    pub title: String,
    /// The suggested site's home page.
    pub site_url: String,
    pub reason: String,
}

/// What the Assistant phase needs from the Library: the followed Feeds to describe (titles and
/// host names only, sampled to at most `feed_suggestions::MAX_FEEDS`), the followed hosts to
/// leave out of the answer, and every followed Feed URL.
pub struct AssistantInput {
    pub feeds: Vec<FollowedFeed>,
    pub followed_hosts: HashSet<String>,
    pub known_urls: Vec<String>,
}

impl Library {
    /// The input for Assistant Feed suggestions based on `feed_ids`, or on the whole Library when
    /// `feed_ids` is empty. Unknown ids are skipped.
    pub fn assistant_suggestion_input(&self, feed_ids: &[i64]) -> Result<AssistantInput> {
        let conn = self.conn();
        // Sidebar order, so a sample of a big Library covers every Folder.
        let all: Vec<(i64, String, String, Option<String>)> = conn
            .prepare(
                "SELECT f.id, f.title, f.url, f.site_url FROM feed f
                 LEFT JOIN folder d ON d.id = f.folder_id
                 ORDER BY d.position IS NOT NULL, d.position, f.position, f.id",
            )?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
            .collect::<rusqlite::Result<_>>()?;
        let host_of = |url: &str, site: &Option<String>| {
            site.as_deref()
                .and_then(feed_suggestions::host_key)
                .or_else(|| feed_suggestions::host_key(url))
        };
        // Both the site's and the Feed's own host count as followed.
        let followed_hosts = all
            .iter()
            .flat_map(|(_, _, url, site)| {
                [
                    feed_suggestions::host_key(url),
                    site.as_deref().and_then(feed_suggestions::host_key),
                ]
            })
            .flatten()
            .collect();
        let chosen: Vec<FollowedFeed> = all
            .iter()
            .filter(|(id, ..)| feed_ids.is_empty() || feed_ids.contains(id))
            .map(|(_, title, url, site)| FollowedFeed {
                title: title.clone(),
                site: host_of(url, site).unwrap_or_default(),
            })
            .collect();
        Ok(AssistantInput {
            feeds: feed_suggestions::sample(&chosen, feed_suggestions::MAX_FEEDS),
            followed_hosts,
            known_urls: all.into_iter().map(|(_, _, url, _)| url).collect(),
        })
    }
}

/// Checks each site the Assistant suggested with the same discovery as Add Feed and keeps the
/// first Feed it offers that the Library doesn't follow. Returns those Feeds, in the Assistant's
/// order, and how many sites were dropped because no real Feed was found there.
pub async fn verify_sites(
    fetcher: &Fetcher,
    sites: &[SiteSuggestion],
    known_urls: &[String],
) -> (Vec<SiteFeed>, usize) {
    let found = futures::future::join_all(
        sites
            .iter()
            .map(|site| suggest_feeds(fetcher, &site.url, known_urls)),
    )
    .await;
    let mut seen = HashSet::new();
    let mut feeds = Vec::new();
    for (site, result) in sites.iter().zip(found) {
        let Some(feed) = result.ok().and_then(|list| list.into_iter().next()) else {
            continue;
        };
        if !seen.insert(url_key(&feed.url)) {
            continue;
        }
        feeds.push(SiteFeed {
            url: feed.url,
            title: feed.title,
            site_url: site.url.clone(),
            reason: site.reason.clone(),
        });
    }
    let dropped = sites.len() - feeds.len();
    (feeds, dropped)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::DIR_NAME;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    const RSS: &str = r#"<?xml version="1.0"?><rss version="2.0"><channel><title>Site</title><link>http://x/</link><item><title>One</title><guid>1</guid></item></channel></rss>"#;

    /// Serves `(path, status, content_type, body)` routes on localhost; unknown paths get 404.
    fn serve(routes: Vec<(&'static str, &'static str, String)>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let mut buf = [0u8; 2048];
                let n = stream.read(&mut buf).unwrap_or(0);
                let request = String::from_utf8_lossy(&buf[..n]);
                let path = request.split_whitespace().nth(1).unwrap_or("/");
                let reply = match routes.iter().find(|(p, ..)| *p == path) {
                    Some((_, kind, body)) => format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    ),
                    None => {
                        "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                            .into()
                    }
                };
                let _ = stream.write_all(reply.as_bytes());
            }
        });
        base
    }

    fn fetcher() -> Fetcher {
        Fetcher::new("media://localhost/").unwrap()
    }

    const TWO_FEEDS: &str = r#"<head><link rel="alternate" type="application/rss+xml" title="Posts" href="/feed.xml">
               <link rel="alternate" type="application/atom+xml" title="Comments" href="/atom.xml"></head>"#;

    #[tokio::test]
    async fn suggests_the_feeds_a_site_advertises() {
        let base = serve(vec![
            ("/", "text/html", TWO_FEEDS.into()),
            ("/feed.xml", "application/rss+xml", RSS.into()),
            ("/atom.xml", "application/rss+xml", RSS.into()),
        ]);
        let suggestions = suggest_feeds(&fetcher(), &base, &[]).await.unwrap();
        assert_eq!(
            suggestions,
            vec![
                Suggestion {
                    url: format!("{base}/feed.xml"),
                    title: "Posts".into()
                },
                Suggestion {
                    url: format!("{base}/atom.xml"),
                    title: "Comments".into()
                },
            ]
        );
    }

    // Bug (0.6.1): a site with two Feeds X and Y, both already in the Library, still suggested
    // Y when asked from X. The whole run through the Library (`suggestion_source`) must leave
    // out every followed Feed.
    #[tokio::test]
    async fn never_suggests_feeds_the_library_already_follows() {
        let base = serve(vec![
            ("/", "text/html", TWO_FEEDS.into()),
            ("/feed.xml", "application/rss+xml", RSS.into()),
            ("/atom.xml", "application/rss+xml", RSS.into()),
        ]);
        let feed_x = format!("{base}/feed.xml");
        let feed_y = format!("{base}/atom.xml");
        let (_root, library) = library_with(&[
            (feed_x.as_str(), Some(base.as_str())),
            (feed_y.as_str(), Some(base.as_str())),
        ]);
        let source = library.suggestion_source(1).unwrap();
        assert_eq!(source.site_url, format!("{base}/"));
        let suggestions = suggest_feeds(&fetcher(), &source.site_url, &source.known_urls)
            .await
            .unwrap();
        assert!(
            suggestions.is_empty(),
            "already-followed Feeds were suggested: {suggestions:?}"
        );
    }

    // The normalization contract of `url_key`: scheme, `www.` prefix, host case, fragment,
    // default port, trailing slash — including spellings `Url::parse` itself rejects.
    #[test]
    fn url_key_treats_spelling_variants_as_one_feed() {
        let variants = [
            "http://example.com/feed.xml",
            "https://example.com/feed.xml",
            "http://www.example.com/feed.xml",
            "https://WWW.Example.COM/feed.xml/",
            "http://example.com/feed.xml#frag",
            "http://example.com:80/feed.xml",
            "example.com/feed.xml", // no scheme: parses only as a relative URL
        ];
        for spelling in variants {
            assert_eq!(
                url_key(spelling),
                url_key(variants[0]),
                "spelling {spelling:?}"
            );
        }
        // A `www.` prefix on an IP-literal host also fails to parse; still the same Feed.
        assert_eq!(
            url_key("http://www.127.0.0.1:8080/feed.xml"),
            url_key("https://127.0.0.1:8080/feed.xml/")
        );
    }

    #[tokio::test]
    async fn leaves_out_feeds_the_library_follows_even_spelled_differently() {
        let base = serve(vec![
            ("/", "text/html", TWO_FEEDS.into()),
            ("/feed.xml", "application/rss+xml", RSS.into()),
            ("/atom.xml", "application/rss+xml", RSS.into()),
        ]);
        // Followed as https with a trailing slash; the site links it as http without one.
        let known = vec![format!("{}/feed.xml/", base.replace("http://", "https://"))];
        let suggestions = suggest_feeds(&fetcher(), &base, &known).await.unwrap();
        assert_eq!(suggestions.len(), 1);
        assert!(suggestions[0].url.ends_with("/atom.xml"));
    }

    // Bug (0.6.1): every spelling of a followed Feed must count as followed — scheme (http vs
    // https), a `www.` prefix on the host, a trailing slash — for both Feeds of the site.
    // A `www.` prefix on the host makes `Url::parse` reject the URL (it reads the host as a bad
    // IPv4 address), and the old fallback keyed such a URL by its raw string, so the followed
    // Feed was offered back.
    #[tokio::test]
    async fn leaves_out_followed_feeds_spelled_with_www_scheme_or_slash() {
        let base = serve(vec![
            ("/", "text/html", TWO_FEEDS.into()),
            ("/feed.xml", "application/rss+xml", RSS.into()),
            ("/atom.xml", "application/rss+xml", RSS.into()),
        ]);
        let host = base.strip_prefix("http://").unwrap();
        let known = vec![
            format!("https://www.{host}/feed.xml"), // https + www, no slash
            format!("http://{host}/atom.xml/"),     // http + trailing slash
        ];
        let suggestions = suggest_feeds(&fetcher(), &base, &known).await.unwrap();
        assert!(
            suggestions.is_empty(),
            "already-followed Feeds were suggested: {suggestions:?}"
        );
    }

    /// Like `serve`, but `redirects` answer 301 with a `Location` header.
    fn serve_with_redirects(
        routes: Vec<(&'static str, &'static str, String)>,
        redirects: Vec<(&'static str, String)>,
    ) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let mut buf = [0u8; 2048];
                let n = stream.read(&mut buf).unwrap_or(0);
                let request = String::from_utf8_lossy(&buf[..n]);
                let path = request.split_whitespace().nth(1).unwrap_or("/");
                let reply = if let Some((_, location)) = redirects.iter().find(|(p, ..)| *p == path)
                {
                    format!(
                        "HTTP/1.1 301 Moved Permanently\r\nLocation: {location}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                    )
                } else {
                    match routes.iter().find(|(p, ..)| *p == path) {
                        Some((_, kind, body)) => format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                            body.len()
                        ),
                        None => {
                            "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                                .into()
                        }
                    }
                };
                let _ = stream.write_all(reply.as_bytes());
            }
        });
        base
    }

    // Bug (0.6.1): a link whose redirect lands on a followed Feed's final URL must not be
    // offered, even though the linked URL itself is not in the Library.
    #[tokio::test]
    async fn leaves_out_a_link_that_redirects_to_a_followed_feed() {
        let page = r#"<head><link rel="alternate" type="application/rss+xml" title="Posts" href="/old.xml"></head>"#;
        let base = serve_with_redirects(
            vec![
                ("/", "text/html", page.into()),
                ("/feed.xml", "application/rss+xml", RSS.into()),
            ],
            vec![("/old.xml", "/feed.xml".to_owned())],
        );
        // The Library follows the Feed under its final (post-redirect) URL.
        let known = vec![format!("{base}/feed.xml")];
        let suggestions = suggest_feeds(&fetcher(), &base, &known).await.unwrap();
        assert!(
            suggestions.is_empty(),
            "a followed Feed was suggested via a redirect: {suggestions:?}"
        );
    }

    // Bug (0.6.1): same when the Library stores the pre-redirect URL and the site links
    // another address that redirects onto it.
    #[tokio::test]
    async fn leaves_out_a_redirect_onto_the_stored_pre_redirect_url() {
        let page = r#"<head><link rel="alternate" type="application/rss+xml" title="Posts" href="/new.xml"></head>"#;
        let base = serve_with_redirects(
            vec![
                ("/", "text/html", page.into()),
                ("/old.xml", "application/rss+xml", RSS.into()),
            ],
            vec![("/new.xml", "/old.xml".to_owned())],
        );
        // The Library follows the Feed under the URL it was subscribed with (pre-redirect).
        let known = vec![format!("{base}/old.xml")];
        let suggestions = suggest_feeds(&fetcher(), &base, &known).await.unwrap();
        assert!(
            suggestions.is_empty(),
            "a followed Feed was suggested via a redirect: {suggestions:?}"
        );
    }

    // Bug (0.6.0): the UI used a "fast" path that offered every common Feed path unvalidated,
    // so a site without Feed links produced a list of 404s to "follow".
    #[tokio::test]
    async fn offers_only_common_paths_that_are_real_feeds() {
        let base = serve(vec![
            (
                "/",
                "text/html",
                "<html><body>No links</body></html>".into(),
            ),
            ("/feed", "application/rss+xml", RSS.into()),
        ]);
        let suggestions = suggest_feeds(&fetcher(), &base, &[]).await.unwrap();
        assert_eq!(
            suggestions,
            vec![Suggestion {
                url: format!("{base}/feed"),
                title: "Site".into()
            }]
        );
    }

    #[tokio::test]
    async fn drops_links_that_are_not_feeds() {
        let page = r#"<head><link rel="alternate" type="application/rss+xml" title="Posts" href="/feed.xml">
               <link rel="alternate" type="application/rss+xml" title="Broken" href="/gone.xml"></head>"#;
        let base = serve(vec![
            ("/", "text/html", page.into()),
            ("/feed.xml", "application/rss+xml", RSS.into()),
        ]);
        let suggestions = suggest_feeds(&fetcher(), &base, &[]).await.unwrap();
        assert_eq!(suggestions.len(), 1);
        assert_eq!(suggestions[0].title, "Posts");
    }

    #[tokio::test]
    async fn a_site_without_feeds_gives_no_suggestions() {
        let base = serve(vec![("/", "text/html", "<html>nothing</html>".into())]);
        assert!(
            suggest_feeds(&fetcher(), &base, &[])
                .await
                .unwrap()
                .is_empty()
        );
    }

    #[tokio::test]
    async fn an_unreachable_site_is_an_error_not_an_empty_list() {
        let base = serve(vec![]);
        assert!(suggest_feeds(&fetcher(), &base, &[]).await.is_err());
    }

    fn library_with(feeds: &[(&str, Option<&str>)]) -> (tempfile::TempDir, Library) {
        let root = tempfile::tempdir().unwrap();
        let library = Library::create(&root.path().join(DIR_NAME)).unwrap();
        for (url, site) in feeds {
            library.add_feed(url, url, *site, None).unwrap();
        }
        (root, library)
    }

    // Bug (0.6.0): the UI compared candidates against the Feeds' *site* URLs, so the Feed you
    // asked about was offered back to you. The Library now supplies its Feed URLs itself.
    #[test]
    fn the_source_knows_every_followed_feed_url() {
        let (_root, library) = library_with(&[
            ("https://a.example/feed.xml", Some("https://a.example/")),
            ("https://b.example/rss", None),
        ]);
        let source = library.suggestion_source(1).unwrap();
        assert_eq!(source.site_url, "https://a.example/");
        let mut known = source.known_urls;
        known.sort();
        assert_eq!(
            known,
            vec!["https://a.example/feed.xml", "https://b.example/rss"]
        );
    }

    // Bug (0.6.0): a Feed without a site URL failed with "doesn't look like a web address".
    #[test]
    fn a_feed_without_a_site_url_looks_at_its_own_host() {
        let (_root, library) = library_with(&[("https://b.example/blog/rss", None)]);
        assert_eq!(
            library.suggestion_source(1).unwrap().site_url,
            "https://b.example/"
        );
    }

    #[test]
    fn an_unknown_feed_is_not_found() {
        let (_root, library) = library_with(&[]);
        assert!(matches!(
            library.suggestion_source(42),
            Err(Error::NotFound)
        ));
    }

    // #152 acceptance: Assistant verification drops candidates that don't resolve to a Feed.
    #[tokio::test]
    async fn verify_sites_keeps_only_sites_with_a_real_feed() {
        let good = serve(vec![
            ("/", "text/html", TWO_FEEDS.into()),
            ("/feed.xml", "application/rss+xml", RSS.into()),
            ("/atom.xml", "application/rss+xml", RSS.into()),
        ]);
        let no_feed = serve(vec![("/", "text/html", "<html>just a page</html>".into())]);
        let gone = serve(vec![]);
        let sites = vec![
            SiteSuggestion {
                url: format!("{no_feed}/"),
                reason: "invented".into(),
            },
            SiteSuggestion {
                url: format!("{good}/"),
                reason: "fits".into(),
            },
            SiteSuggestion {
                url: format!("{gone}/"),
                reason: "dead".into(),
            },
        ];
        let (feeds, dropped) = verify_sites(&fetcher(), &sites, &[]).await;
        assert_eq!(dropped, 2);
        assert_eq!(
            feeds,
            vec![SiteFeed {
                url: format!("{good}/feed.xml"),
                title: "Posts".into(),
                site_url: format!("{good}/"),
                reason: "fits".into(),
            }]
        );
    }

    #[tokio::test]
    async fn verify_sites_skips_feeds_the_library_follows() {
        let good = serve(vec![
            ("/", "text/html", TWO_FEEDS.into()),
            ("/feed.xml", "application/rss+xml", RSS.into()),
            ("/atom.xml", "application/rss+xml", RSS.into()),
        ]);
        let sites = vec![SiteSuggestion {
            url: format!("{good}/"),
            reason: "fits".into(),
        }];
        let (feeds, _) = verify_sites(&fetcher(), &sites, &[format!("{good}/feed.xml")]).await;
        assert_eq!(feeds[0].title, "Comments", "the next Feed of that site");
    }

    #[test]
    fn assistant_input_sends_titles_and_hosts_and_knows_followed_hosts() {
        let (_root, library) = library_with(&[
            (
                "https://feeds.example.com/a.xml",
                Some("https://www.a.example/"),
            ),
            ("https://b.example/rss", None),
        ]);
        let all = library.assistant_suggestion_input(&[]).unwrap();
        assert_eq!(
            all.feeds,
            vec![
                FollowedFeed {
                    title: "https://feeds.example.com/a.xml".into(),
                    site: "a.example".into()
                },
                FollowedFeed {
                    title: "https://b.example/rss".into(),
                    site: "b.example".into()
                },
            ]
        );
        for host in ["a.example", "feeds.example.com", "b.example"] {
            assert!(all.followed_hosts.contains(host), "{host}");
        }
        assert_eq!(all.known_urls.len(), 2);
        let one = library.assistant_suggestion_input(&[2, 99]).unwrap();
        assert_eq!(one.feeds.len(), 1);
        assert_eq!(one.feeds[0].site, "b.example");
        assert_eq!(one.followed_hosts.len(), 3, "still every followed host");
    }
}
