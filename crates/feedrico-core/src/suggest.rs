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

/// The same Feed whatever the scheme, trailing slash or fragment: `http://x/feed/` and
/// `https://x/feed` are one Feed for suggestions.
fn url_key(url: &str) -> String {
    match Url::parse(url) {
        Ok(u) => {
            let host = u.host_str().unwrap_or_default().to_ascii_lowercase();
            let host = host.strip_prefix("www.").unwrap_or(&host).to_owned();
            let port = u.port().map(|p| format!(":{p}")).unwrap_or_default();
            let query = u.query().map(|q| format!("?{q}")).unwrap_or_default();
            format!("{host}{port}{}{query}", u.path().trim_end_matches('/'))
        }
        Err(_) => url.trim().trim_end_matches('/').to_owned(),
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
}
