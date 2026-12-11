//! Feed suggestions based on existing Feeds (issue #152).
//!
//! Pure local discovery: for a Feed's site URL, run autodiscovery and return only the Feeds
//! not already in the Library. No background requests, everything on explicit user action.

use crate::discover::{self, Candidate};
use crate::fetch::{Fetcher, Suggestion};
use crate::{Error, Result};

/// Suggest Feeds from a Feed's site URL by running autodiscovery against it.
/// Only returns Feeds that are not already in `existing_feed_urls`.
///
/// Uses the Fetcher's client to fetch HTML and then parses feed links.
pub async fn suggest_from_site_url(
    fetcher: &Fetcher,
    site_url: &str,
    existing_feed_urls: &[String],
) -> Result<Vec<Suggestion>> {
    let start = discover::normalize_input(site_url)
        .ok_or_else(|| Error::Feed("that doesn't look like a web address".into()))?;

    // Get the HTML of the site
    let body = fetcher.fetch_html(start.as_str()).await?;
    let base = url::Url::parse(site_url).unwrap_or(start);

    // Find feed links in the HTML
    let mut candidates = discover::feed_links(&body, &base);

    // If no links found, try common paths
    if candidates.is_empty() {
        candidates = discover::common_candidates(&base);
    }

    // Filter out existing feed URLs and validate each candidate
    let mut suggestions = Vec::new();
    let existing_set: std::collections::HashSet<_> = existing_feed_urls.iter().collect();

    for candidate in candidates {
        // Skip if already exists
        if existing_set.contains(&candidate.url) {
            continue;
        }

        // Try to fetch and validate the candidate - ignore errors gracefully
        if let Ok(Some(suggestion)) = fetcher.validate_feed(&candidate.url).await {
            // Check again against existing (URL might have been normalized)
            if !existing_set.contains(&suggestion.url) {
                suggestions.push(suggestion);
            }
        }
    }

    Ok(suggestions)
}

/// Suggest Feeds from a Feed's site URL using only the feed_links discovery (no network validation).
/// This is faster but less accurate - it doesn't verify that the discovered URLs are actually valid Feeds.
/// Used when we want to show suggestions quickly from the context menu.
pub async fn suggest_from_site_url_fast(
    fetcher: &Fetcher,
    site_url: &str,
    existing_feed_urls: &[String],
) -> Result<Vec<Candidate>> {
    let start = discover::normalize_input(site_url)
        .ok_or_else(|| Error::Feed("that doesn't look like a web address".into()))?;

    // Get the HTML of the site
    let body = fetcher.fetch_html(start.as_str()).await?;
    let base = url::Url::parse(site_url).unwrap_or(start);

    // Find feed links in the HTML
    let mut candidates = discover::feed_links(&body, &base);

    // If no links found, try common paths
    if candidates.is_empty() {
        candidates = discover::common_candidates(&base);
    }

    // Filter out existing feed URLs
    let existing_set: std::collections::HashSet<_> = existing_feed_urls.iter().collect();
    let filtered: Vec<Candidate> = candidates
        .into_iter()
        .filter(|c| !existing_set.contains(&c.url))
        .collect();

    Ok(filtered)
}

/// Candidate URLs from Assistant suggestions that need verification.
pub async fn verify_candidates(
    fetcher: &Fetcher,
    candidate_urls: &[String],
    existing_feed_urls: &[String],
) -> Result<Vec<Suggestion>> {
    let existing_set: std::collections::HashSet<_> = existing_feed_urls.iter().collect();
    let mut suggestions = Vec::new();

    for url in candidate_urls {
        // Skip if already exists
        if existing_set.contains(url) {
            continue;
        }

        // Try to fetch and validate - ignore errors gracefully
        if let Ok(Some(suggestion)) = fetcher.validate_feed(url).await {
            // Only add if not already in existing
            if !existing_set.contains(&suggestion.url) {
                suggestions.push(suggestion);
            }
        }
    }

    Ok(suggestions)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    const RSS: &str = r#"<?xml version="1.0"?><rss version="2.0"><channel><title>Site</title><link>http://x/</link><item><title>One</title><guid>1</guid></item></channel></rss>"#;

    /// Serves `(path, content_type, body)` routes on localhost; unknown paths get 404.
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

    #[tokio::test]
    async fn suggests_feeds_from_site_with_alternate_links() {
        let page = r#"<head><link rel="alternate" type="application/rss+xml" title="Posts" href="/feed.xml">
               <link rel="alternate" type="application/atom+xml" title="Comments" href="/atom.xml"></head>"#;
        let base = serve(vec![
            ("/", "text/html", page.into()),
            ("/feed.xml", "application/rss+xml", RSS.into()),
            ("/atom.xml", "application/rss+xml", RSS.into()),
        ]);

        let fetcher = fetcher();
        let suggestions = suggest_from_site_url(&fetcher, &base, &[]).await.unwrap();

        assert_eq!(suggestions.len(), 2);
        let urls: Vec<_> = suggestions.iter().map(|s| &s.url).collect();
        assert!(urls.iter().any(|u| u.contains("feed.xml")));
        assert!(urls.iter().any(|u| u.contains("atom.xml")));
    }

    #[tokio::test]
    async fn filters_out_existing_feeds() {
        let page = r#"<head><link rel="alternate" type="application/rss+xml" title="Posts" href="/feed.xml">
               <link rel="alternate" type="application/atom+xml" title="Comments" href="/atom.xml"></head>"#;
        let base = serve(vec![
            ("/", "text/html", page.into()),
            ("/feed.xml", "application/rss+xml", RSS.into()),
            ("/atom.xml", "application/rss+xml", RSS.into()),
        ]);

        let fetcher = fetcher();
        let existing = vec![format!("{base}/feed.xml")];
        let suggestions = suggest_from_site_url(&fetcher, &base, &existing)
            .await
            .unwrap();

        assert_eq!(suggestions.len(), 1);
        assert!(suggestions[0].url.contains("atom.xml"));
    }

    #[tokio::test]
    async fn fast_suggest_returns_candidates_without_validation() {
        let page = r#"<head><link rel="alternate" type="application/rss+xml" title="Posts" href="/feed.xml">
               <link rel="alternate" type="application/atom+xml" href="/atom.xml"></head>"#;
        let base = serve(vec![("/", "text/html", page.into())]);

        let fetcher = fetcher();
        let candidates = suggest_from_site_url_fast(&fetcher, &base, &[])
            .await
            .unwrap();

        assert_eq!(candidates.len(), 2);
        assert!(candidates.iter().any(|c| c.url.contains("feed.xml")));
        assert!(candidates.iter().any(|c| c.url.contains("atom.xml")));
    }

    #[tokio::test]
    async fn verify_candidates_filters_and_validates() {
        let base = serve(vec![
            ("/valid.xml", "application/rss+xml", RSS.into()),
            ("/invalid.xml", "text/html", "<html>nope</html>".into()),
        ]);

        let fetcher = fetcher();
        let candidate_urls = vec![
            format!("{base}/valid.xml"),
            format!("{base}/invalid.xml"),
            format!("{base}/nonexistent.xml"),
        ];

        let suggestions = verify_candidates(&fetcher, &candidate_urls, &[])
            .await
            .unwrap();

        assert_eq!(suggestions.len(), 1);
        assert!(suggestions[0].url.contains("valid.xml"));
    }

    #[tokio::test]
    async fn empty_site_returns_empty_suggestions() {
        let base = serve(vec![(
            "/",
            "text/html",
            "<html><body>No feeds here</body></html>".into(),
        )]);

        let fetcher = fetcher();
        let result = suggest_from_site_url(&fetcher, &base, &[]).await;
        // Should return empty vec or error (if common paths fail)
        assert!(result.is_ok());
        let suggestions = result.unwrap();
        assert_eq!(suggestions.len(), 0);
    }
}
