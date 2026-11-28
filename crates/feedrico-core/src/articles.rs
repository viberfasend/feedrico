//! Articles: storing fetched entries, listing them per view, Read and Starred state, Pruning.

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::parse::{EnclosureKind, ParsedEntry, ParsedVideo};
use crate::{Error, Library, Result};

/// Anything before this is treated as a missing or bogus date (1995-01-01).
const EARLIEST_PLAUSIBLE: i64 = 788_918_400;

/// See "Article Date" in GLOSSARY.md.
pub fn article_date(published_at: Option<i64>, first_seen_at: i64) -> i64 {
    match published_at {
        Some(t) if (EARLIEST_PLAUSIBLE..=first_seen_at).contains(&t) => t,
        _ => first_seen_at,
    }
}

/// Inserts a new Article or updates an edited one. Returns the id if the Article is new.
pub(crate) fn upsert(
    conn: &Connection,
    feed_id: i64,
    e: &ParsedEntry,
    now: i64,
) -> Result<Option<i64>> {
    let existing: Option<(i64, String, String, Option<String>)> = conn
        .query_row(
            "SELECT id, title, content_html, video FROM article WHERE feed_id = ?1 AND identity = ?2",
            params![feed_id, e.identity],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;

    match existing {
        // Edited upstream: refresh the content, keep Read/Starred and the Article Date.
        Some((id, title, html, video)) => {
            let new_video = video_json(e)?;
            if title != e.title || html != e.content_html || video != new_video {
                conn.execute(
                    "UPDATE article SET title = ?2, content_html = ?3, content_text = ?4, excerpt = ?5,
                            url = ?6, author = ?7, lead_image = ?8, video = ?9
                     WHERE id = ?1",
                    params![
                        id,
                        e.title,
                        e.content_html,
                        e.content_text,
                        e.excerpt,
                        e.url,
                        e.author,
                        lead_key(e),
                        new_video
                    ],
                )?;
            }
            Ok(None)
        }
        None => {
            conn.execute(
                "INSERT INTO article (feed_id, identity, url, title, author, content_html, content_text,
                                      excerpt, published_at, first_seen_at, article_date, lead_image, video)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                params![
                    feed_id,
                    e.identity,
                    e.url,
                    e.title,
                    e.author,
                    e.content_html,
                    e.content_text,
                    e.excerpt,
                    e.published_at,
                    now,
                    article_date(e.published_at, now),
                    lead_key(e),
                    video_json(e)?,
                ],
            )?;
            let id = conn.last_insert_rowid();
            for enc in &e.enclosures {
                conn.execute(
                    "INSERT INTO enclosure (article_id, url, mime_type, length, duration_secs, kind, player_url)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![
                        id,
                        enc.url,
                        enc.mime_type,
                        enc.length,
                        enc.duration_secs,
                        enc.kind.as_str(),
                        enc.player_url
                    ],
                )?;
            }
            for url in &e.images {
                conn.execute(
                    "INSERT OR IGNORE INTO article_media (article_id, source_url) VALUES (?1, ?2)",
                    params![id, url],
                )?;
            }
            Ok(Some(id))
        }
    }
}

fn lead_key(e: &ParsedEntry) -> Option<String> {
    e.lead_image.as_deref().map(crate::sanitize::media_key)
}

/// The Article's video metadata as the JSON stored in the `video` column (schema V4).
fn video_json(e: &ParsedEntry) -> Result<Option<String>> {
    Ok(e.video.as_ref().map(serde_json::to_string).transpose()?)
}

/// Which Articles a list shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum View {
    AllUnread,
    Starred,
    /// `since` is local midnight in unix seconds; the UI knows the user's time zone.
    Today {
        since: i64,
    },
    Feed {
        id: i64,
    },
    Folder {
        id: i64,
    },
    /// Full-text search; the query lives in `ListQuery::search`. Scoped to one Feed or one
    /// Folder when set, otherwise the whole Library. `since`/`until` bound the Article Date
    /// (unix seconds, inclusive), `fts` says the query text is a raw FTS5 MATCH expression
    /// (an Assistant's, #122) instead of plain text.
    Search {
        #[serde(default)]
        feed: Option<i64>,
        #[serde(default)]
        folder: Option<i64>,
        #[serde(default)]
        since: Option<i64>,
        #[serde(default)]
        until: Option<i64>,
        #[serde(default)]
        fts: bool,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Sort {
    #[default]
    NewestFirst,
    OldestFirst,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListQuery {
    pub view: View,
    #[serde(default)]
    pub sort: Sort,
    #[serde(default)]
    pub search: Option<String>,
    /// Only Articles with a Lead Image (the Gallery Layout).
    #[serde(default)]
    pub with_lead_image: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleRow {
    pub id: i64,
    pub feed_id: i64,
    pub feed_title: String,
    pub title: String,
    pub excerpt: String,
    pub article_date: i64,
    pub is_read: bool,
    pub is_starred: bool,
    /// Media key of the Lead Image, if any.
    pub lead_image: Option<String>,
    /// Media key of the Feed's cached favicon, if any.
    pub favicon: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleDetail {
    pub id: i64,
    pub feed_id: i64,
    pub feed_title: String,
    pub feed_site_url: Option<String>,
    pub title: String,
    pub url: Option<String>,
    pub author: Option<String>,
    pub content_html: String,
    pub article_date: i64,
    pub is_read: bool,
    pub is_starred: bool,
    /// Media key of the Feed's cached favicon, if any.
    pub favicon: Option<String>,
    pub enclosures: Vec<Enclosure>,
    /// The video this Article is about or embeds (platform, id, duration, views, thumbnail).
    pub video: Option<ParsedVideo>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Enclosure {
    pub url: String,
    pub mime_type: Option<String>,
    pub length: Option<i64>,
    /// Play time in seconds (MediaRSS `duration` / JSON Feed `duration_in_seconds`).
    pub duration_secs: Option<i64>,
    pub kind: EnclosureKind,
    /// Player page (`media:player`) when the URL is not a direct media file.
    pub player_url: Option<String>,
}

/// SQL `WHERE` clause and parameters for a query. Columns refer to `article a`.
/// `match_expr` is the resolved FTS5 MATCH expression for a search (see `Library::search_match`).
fn filter(q: &ListQuery, match_expr: &str) -> (String, Vec<rusqlite::types::Value>) {
    filter_bounded(q, match_expr, None)
}

/// `filter` plus an optional `first_seen_at > t` bound, so a View can be asked for only the
/// Articles that arrived after a moment (the "New Articles · show" offer).
fn filter_bounded(
    q: &ListQuery,
    match_expr: &str,
    first_seen_after: Option<i64>,
) -> (String, Vec<rusqlite::types::Value>) {
    let (mut clause, mut args) = view_filter(q, match_expr);
    if q.with_lead_image {
        clause = format!("({clause}) AND a.lead_image IS NOT NULL");
    }
    if let Some(t) = first_seen_after {
        clause = format!("({clause}) AND a.first_seen_at > ?");
        args.push(rusqlite::types::Value::Integer(t));
    }
    (clause, args)
}

fn view_filter(q: &ListQuery, match_expr: &str) -> (String, Vec<rusqlite::types::Value>) {
    use rusqlite::types::Value;
    match q.view {
        View::AllUnread => ("a.is_read = 0".into(), vec![]),
        View::Starred => ("a.is_starred = 1".into(), vec![]),
        View::Today { since } => ("a.article_date >= ?".into(), vec![Value::Integer(since)]),
        View::Feed { id } => ("a.feed_id = ?".into(), vec![Value::Integer(id)]),
        View::Folder { id } => (
            "a.feed_id IN (SELECT id FROM feed WHERE folder_id = ?)".into(),
            vec![Value::Integer(id)],
        ),
        View::Search {
            feed,
            folder,
            since,
            until,
            ..
        } => {
            let mut clause =
                String::from("a.id IN (SELECT rowid FROM article_fts WHERE article_fts MATCH ?)");
            let mut args = vec![Value::Text(match_expr.to_string())];
            if let Some(id) = feed {
                clause.push_str(" AND a.feed_id = ?");
                args.push(Value::Integer(id));
            } else if let Some(id) = folder {
                clause.push_str(" AND a.feed_id IN (SELECT id FROM feed WHERE folder_id = ?)");
                args.push(Value::Integer(id));
            }
            if let Some(s) = since {
                clause.push_str(" AND a.article_date >= ?");
                args.push(Value::Integer(s));
            }
            if let Some(u) = until {
                clause.push_str(" AND a.article_date <= ?");
                args.push(Value::Integer(u));
            }
            (clause, args)
        }
    }
}

/// Turns user input into a safe FTS5 prefix query: every word must match, as a prefix.
fn fts_query(input: &str) -> String {
    let terms: Vec<String> = input
        .split_whitespace()
        .map(|w| {
            w.chars()
                .filter(|c| c.is_alphanumeric())
                .collect::<String>()
        })
        .filter(|w| !w.is_empty())
        .map(|w| format!("\"{w}\"*"))
        .collect();
    if terms.is_empty() {
        "\"\"".into()
    } else {
        terms.join(" ")
    }
}

impl Library {
    /// The FTS5 MATCH expression a search runs. Plain text is escaped into a safe prefix query
    /// as always; a raw expression (`View::Search { fts: true }`, an Assistant's #122) is used
    /// as written, but only when it parses against the index — anything invalid falls back to
    /// the escaped plain-text query, so a broken generated query still searches.
    fn search_match(&self, q: &ListQuery) -> String {
        let input = q.search.as_deref().unwrap_or("");
        let raw = matches!(q.view, View::Search { fts: true, .. });
        if !raw {
            return fts_query(input);
        }
        let parses = match self.conn().query_row(
            "SELECT rowid FROM article_fts WHERE article_fts MATCH ? LIMIT 1",
            rusqlite::params![input],
            |_| Ok(()),
        ) {
            Ok(_) | Err(rusqlite::Error::QueryReturnedNoRows) => true,
            Err(_) => false,
        };
        if parses {
            input.to_string()
        } else {
            fts_query(input)
        }
    }

    pub fn count_articles(&self, q: &ListQuery) -> Result<i64> {
        let (clause, args) = filter(q, &self.search_match(q));
        Ok(self.conn().query_row(
            &format!("SELECT count(*) FROM article a WHERE {clause}"),
            rusqlite::params_from_iter(args),
            |r| r.get(0),
        )?)
    }

    /// How many Articles of the View were first seen after `first_seen_after` (unix seconds).
    /// The UI offers "New Articles · show" only when this is > 0 for the View being read, so
    /// the offer never appears when the new Articles are all outside that View.
    pub fn count_new_articles(&self, q: &ListQuery, first_seen_after: i64) -> Result<i64> {
        let (clause, args) = filter_bounded(q, &self.search_match(q), Some(first_seen_after));
        Ok(self.conn().query_row(
            &format!("SELECT count(*) FROM article a WHERE {clause}"),
            rusqlite::params_from_iter(args),
            |r| r.get(0),
        )?)
    }

    pub fn list_articles(&self, q: &ListQuery, offset: i64, limit: i64) -> Result<Vec<ArticleRow>> {
        self.list_rows(q, false, limit, Some(offset))
    }

    /// The first `limit` Articles of a View for Assistant input (#120/#121): the same rows the
    /// list shows, optionally unread-only, never touching Read or Starred.
    pub fn list_view_input(
        &self,
        q: &ListQuery,
        unread_only: bool,
        limit: i64,
    ) -> Result<Vec<ArticleRow>> {
        self.list_rows(q, unread_only, limit, None)
    }

    /// The 0-based position of Article `id` in the View's sorted list, so a link in an Assistant
    /// result can open it exactly like a click in the list (#120/#121). `None` when the Article
    /// is not in the View.
    pub fn article_index(&self, q: &ListQuery, id: i64) -> Result<Option<i64>> {
        use rusqlite::types::Value;
        let date: Option<i64> = self
            .conn()
            .query_row(
                "SELECT article_date FROM article WHERE id = ?1",
                [id],
                |r| r.get(0),
            )
            .optional()?;
        let Some(date) = date else { return Ok(None) };
        let (clause, args) = filter(q, &self.search_match(q));
        // The clause's `?` placeholders take the parameter indices 1..=base, so the two extra
        // parameters are addressed explicitly.
        let base = args.len();
        let id_p = base + 1;
        let date_p = base + 2;
        let mut all = args.clone();
        all.push(Value::Integer(id));
        all.push(Value::Integer(date));
        // The Article must be in the View at all (an unread View has no index for a read one).
        let mut with_id = args;
        with_id.push(Value::Integer(id));
        let in_view: i64 = self.conn().query_row(
            &format!("SELECT count(*) FROM article a WHERE {clause} AND a.id = ?{id_p}"),
            rusqlite::params_from_iter(with_id),
            |r| r.get(0),
        )?;
        if in_view == 0 {
            return Ok(None);
        }
        let ahead = match q.sort {
            Sort::NewestFirst => format!(
                "(a.article_date > ?{date_p} OR (a.article_date = ?{date_p} AND a.id > ?{id_p}))"
            ),
            Sort::OldestFirst => format!(
                "(a.article_date < ?{date_p} OR (a.article_date = ?{date_p} AND a.id < ?{id_p}))"
            ),
        };
        let count: i64 = self.conn().query_row(
            &format!("SELECT count(*) FROM article a WHERE {clause} AND {ahead}"),
            rusqlite::params_from_iter(all),
            |r| r.get(0),
        )?;
        Ok(Some(count))
    }

    fn list_rows(
        &self,
        q: &ListQuery,
        unread_only: bool,
        limit: i64,
        offset: Option<i64>,
    ) -> Result<Vec<ArticleRow>> {
        let (mut clause, mut args) = filter(q, &self.search_match(q));
        if unread_only {
            clause = format!("({clause}) AND a.is_read = 0");
        }
        let order = match q.sort {
            Sort::NewestFirst => "a.article_date DESC, a.id DESC",
            Sort::OldestFirst => "a.article_date ASC, a.id ASC",
        };
        let sql = match offset {
            Some(o) => {
                args.push(limit.into());
                args.push(o.into());
                format!(
                    "SELECT a.id, a.feed_id, f.title, a.title, a.excerpt, a.article_date, a.is_read, a.is_starred,
                            a.lead_image, m.hash
                     FROM article a JOIN feed f ON f.id = a.feed_id
                     LEFT JOIN media m ON m.hash = f.favicon_hash
                     WHERE {clause} ORDER BY {order} LIMIT ? OFFSET ?"
                )
            }
            None => {
                args.push(limit.into());
                format!(
                    "SELECT a.id, a.feed_id, f.title, a.title, a.excerpt, a.article_date, a.is_read, a.is_starred,
                            a.lead_image, m.hash
                     FROM article a JOIN feed f ON f.id = a.feed_id
                     LEFT JOIN media m ON m.hash = f.favicon_hash
                     WHERE {clause} ORDER BY {order} LIMIT ?"
                )
            }
        };
        let mut stmt = self.conn().prepare_cached(&sql)?;
        let rows = stmt
            .query_map(rusqlite::params_from_iter(args), |r| {
                Ok(ArticleRow {
                    id: r.get(0)?,
                    feed_id: r.get(1)?,
                    feed_title: r.get(2)?,
                    title: r.get(3)?,
                    excerpt: r.get(4)?,
                    article_date: r.get(5)?,
                    is_read: r.get(6)?,
                    is_starred: r.get(7)?,
                    lead_image: r.get(8)?,
                    favicon: r.get(9)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(rows)
    }

    pub fn article(&self, id: i64) -> Result<ArticleDetail> {
        let conn = self.conn();
        let mut video_raw: Option<String> = None;
        let mut detail = conn
            .query_row(
                "SELECT a.id, a.feed_id, f.title, f.site_url, a.title, a.url, a.author, a.content_html,
                        a.article_date, a.is_read, a.is_starred, m.hash, a.video
                 FROM article a JOIN feed f ON f.id = a.feed_id
                 LEFT JOIN media m ON m.hash = f.favicon_hash
                 WHERE a.id = ?1",
                [id],
                |r| {
                    video_raw = r.get(12)?;
                    Ok(ArticleDetail {
                        id: r.get(0)?,
                        feed_id: r.get(1)?,
                        feed_title: r.get(2)?,
                        feed_site_url: r.get(3)?,
                        title: r.get(4)?,
                        url: r.get(5)?,
                        author: r.get(6)?,
                        content_html: r.get(7)?,
                        article_date: r.get(8)?,
                        is_read: r.get(9)?,
                        is_starred: r.get(10)?,
                        favicon: r.get(11)?,
                        enclosures: Vec::new(),
                        video: None,
                    })
                },
            )
            .optional()?
            .ok_or(Error::NotFound)?;
        detail.video = video_raw.map(|s| serde_json::from_str(&s)).transpose()?;
        let mut stmt = conn.prepare_cached(
            "SELECT url, mime_type, length, duration_secs, kind, player_url FROM enclosure WHERE article_id = ?1 ORDER BY id",
        )?;
        detail.enclosures = stmt
            .query_map([id], |r| {
                let kind: String = r.get(4)?;
                Ok(Enclosure {
                    url: r.get(0)?,
                    mime_type: r.get(1)?,
                    length: r.get(2)?,
                    duration_secs: r.get(3)?,
                    kind: EnclosureKind::from_db(&kind),
                    player_url: r.get(5)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(detail)
    }

    /// Starred Articles with a web link, shaped for Ferrico's `POST /bookmarks`, in one query —
    /// a bulk export never pages through the list. The excerpt becomes the bookmark's
    /// description (empty excerpt → none), the Feed's site URL becomes `feed_url`.
    pub fn starred_ferrico_items(&self) -> Result<Vec<crate::ferrico::SaveBookmarkInput>> {
        let mut stmt = self.conn().prepare(
            "SELECT a.url, a.title, a.excerpt, f.site_url
             FROM article a JOIN feed f ON f.id = a.feed_id
             WHERE a.is_starred = 1 AND a.url IS NOT NULL
             ORDER BY a.article_date DESC, a.id DESC",
        )?;
        let items = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, Option<String>>(3)?,
                ))
            })?
            .filter_map(|row| {
                let (url, title, excerpt, feed_url) = row.ok()?;
                // Only web links can be bookmarked (the same rule as the single save).
                if !(url.starts_with("https://") || url.starts_with("http://")) {
                    return None;
                }
                Some(crate::ferrico::SaveBookmarkInput {
                    url,
                    title,
                    description: if excerpt.is_empty() {
                        None
                    } else {
                        Some(excerpt)
                    },
                    feed_url,
                })
            })
            .collect();
        Ok(items)
    }

    pub fn set_read(&self, id: i64, read: bool) -> Result<()> {
        self.conn().execute(
            "UPDATE article SET is_read = ?2 WHERE id = ?1",
            params![id, read],
        )?;
        Ok(())
    }

    pub fn set_starred(&self, id: i64, starred: bool) -> Result<()> {
        self.conn().execute(
            "UPDATE article SET is_starred = ?2 WHERE id = ?1",
            params![id, starred],
        )?;
        Ok(())
    }

    /// Marks every Article in the view as Read. Returns their ids so the action can be undone.
    pub fn mark_all_read(&self, q: &ListQuery) -> Result<Vec<i64>> {
        let (clause, args) = filter(q, &self.search_match(q));
        let tx = self.conn().unchecked_transaction()?;
        let ids: Vec<i64> = tx
            .prepare(&format!(
                "SELECT a.id FROM article a WHERE a.is_read = 0 AND {clause}"
            ))?
            .query_map(rusqlite::params_from_iter(args), |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        {
            let mut stmt = tx.prepare("UPDATE article SET is_read = 1 WHERE id = ?1")?;
            for id in &ids {
                stmt.execute([id])?;
            }
        }
        tx.commit()?;
        Ok(ids)
    }

    /// Undo for `mark_all_read`.
    pub fn mark_unread(&self, ids: &[i64]) -> Result<()> {
        let tx = self.conn().unchecked_transaction()?;
        {
            let mut stmt = tx.prepare("UPDATE article SET is_read = 0 WHERE id = ?1")?;
            for id in ids {
                stmt.execute([id])?;
            }
        }
        tx.commit()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::feeds::FetchResult;
    use crate::library::DIR_NAME;
    use crate::opml::OpmlFeed;
    use crate::parse::{EnclosureKind, ParsedEnclosure, ParsedEntry, ParsedFeed};

    fn entry(identity: &str, title: &str, published_at: Option<i64>) -> ParsedEntry {
        ParsedEntry {
            identity: identity.into(),
            url: Some(format!("https://x.example/{identity}")),
            title: title.into(),
            author: None,
            content_html: format!("<p>{title} body</p>"),
            content_text: format!("{title} body"),
            excerpt: format!("{title} body"),
            published_at,
            images: vec![],
            lead_image: None,
            enclosures: vec![],
            video: None,
        }
    }

    fn video_entry(identity: &str, views: Option<u64>) -> ParsedEntry {
        let mut e = entry(identity, "A video", Some(1_700_000_000));
        e.video = Some(crate::parse::ParsedVideo {
            host: crate::sanitize::VideoHost::YouTube,
            id: "0A1ouV7iD8o".into(),
            duration: Some(754),
            views,
            thumbnail: Some("https://i1.ytimg.com/vi/0A1ouV7iD8o/hqdefault.jpg".into()),
        });
        e
    }

    fn fetched(entries: Vec<ParsedEntry>) -> FetchResult {
        FetchResult::Fetched {
            feed: ParsedFeed {
                title: None,
                site_url: None,
                entries,
            },
            etag: None,
            last_modified: None,
        }
    }

    fn library_with_feed() -> (tempfile::TempDir, Library) {
        let root = tempfile::tempdir().unwrap();
        let library = Library::create(&root.path().join(DIR_NAME)).unwrap();
        library
            .import_opml(&[OpmlFeed {
                url: "https://x.example/feed".into(),
                title: "X".into(),
                site_url: None,
                folder: Some("F".into()),
            }])
            .unwrap();
        (root, library)
    }

    #[test]
    fn video_metadata_is_stored_on_the_article_and_updated_on_edit() {
        let (_root, library) = library_with_feed();
        library
            .apply_fetch(
                1,
                fetched(vec![video_entry("yt:video:0A1ouV7iD8o", Some(100))]),
            )
            .unwrap();
        let id: i64 = library
            .conn()
            .query_row(
                "SELECT id FROM article WHERE identity = 'yt:video:0A1ouV7iD8o'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let video = library
            .article(id)
            .unwrap()
            .video
            .expect("video metadata on the Article");
        assert_eq!(video.id, "0A1ouV7iD8o");
        assert_eq!(video.duration, Some(754));
        assert_eq!(video.views, Some(100));

        // Edited upstream with unchanged content: the new view count still lands.
        library
            .apply_fetch(
                1,
                fetched(vec![video_entry("yt:video:0A1ouV7iD8o", Some(304_321))]),
            )
            .unwrap();
        assert_eq!(
            library.article(id).unwrap().video.unwrap().views,
            Some(304_321)
        );

        // Plain Articles carry no video metadata.
        library
            .apply_fetch(1, fetched(vec![entry("p1", "Plain", None)]))
            .unwrap();
        let plain: i64 = library
            .conn()
            .query_row("SELECT id FROM article WHERE identity = 'p1'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert!(library.article(plain).unwrap().video.is_none());
        library.close().unwrap();
    }

    #[test]
    fn article_date_rules() {
        let now = 1_800_000_000;
        assert_eq!(article_date(Some(1_700_000_000), now), 1_700_000_000);
        assert_eq!(article_date(None, now), now, "missing → first seen");
        assert_eq!(article_date(Some(now + 3600), now), now, "future → clamped");
        assert_eq!(article_date(Some(0), now), now, "epoch zero is bogus");
    }

    #[test]
    fn edits_keep_state_and_views_filter() {
        let (_root, library) = library_with_feed();
        let outcome = library
            .apply_fetch(
                1,
                fetched(vec![
                    entry("a", "Alpha", Some(1_700_000_000)),
                    entry("b", "Beta", Some(1_700_000_100)),
                ]),
            )
            .unwrap();
        assert_eq!(outcome.new_articles, 2);

        let all = ListQuery {
            view: View::AllUnread,
            sort: Sort::NewestFirst,
            search: None,
            with_lead_image: false,
        };
        let rows = library.list_articles(&all, 0, 50).unwrap();
        assert_eq!(
            rows.iter().map(|r| r.title.as_str()).collect::<Vec<_>>(),
            ["Beta", "Alpha"]
        );

        library.set_read(rows[1].id, true).unwrap();
        library.set_starred(rows[1].id, true).unwrap();

        // Re-fetch with an edited title: no new Article, state kept.
        let outcome = library
            .apply_fetch(
                1,
                fetched(vec![entry("a", "Alpha (updated)", Some(1_700_000_000))]),
            )
            .unwrap();
        assert_eq!(outcome.new_articles, 0);
        let detail = library.article(rows[1].id).unwrap();
        assert_eq!(detail.title, "Alpha (updated)");
        assert!(detail.is_read && detail.is_starred);

        assert_eq!(library.count_articles(&all).unwrap(), 1);
        let starred = ListQuery {
            view: View::Starred,
            ..all.clone()
        };
        assert_eq!(library.count_articles(&starred).unwrap(), 1);
        let folder = ListQuery {
            view: View::Folder { id: 1 },
            ..all.clone()
        };
        assert_eq!(library.count_articles(&folder).unwrap(), 2);
        let oldest = ListQuery {
            sort: Sort::OldestFirst,
            ..folder
        };
        assert_eq!(
            library.list_articles(&oldest, 0, 1).unwrap()[0].title,
            "Alpha (updated)"
        );

        let sidebar = library.sidebar(0).unwrap();
        assert_eq!((sidebar.all_unread, sidebar.starred), (1, 1));
        assert_eq!(sidebar.folders[0].unread, 1);
        library.close().unwrap();
    }

    #[test]
    fn starred_ferrico_items_returns_only_starred_articles_with_a_web_link() {
        let (_root, library) = library_with_feed();
        library
            .apply_fetch(
                1,
                fetched(vec![
                    entry("a", "Alpha", Some(1_700_000_000)),
                    entry("b", "Beta", Some(1_700_000_100)),
                ]),
            )
            .unwrap();
        let mut no_url = entry("c", "Gamma", Some(1_700_000_200));
        no_url.url = None;
        library.apply_fetch(1, fetched(vec![no_url])).unwrap();

        let feed = ListQuery {
            view: View::Feed { id: 1 },
            sort: Sort::NewestFirst,
            search: None,
            with_lead_image: false,
        };
        let rows = library.list_articles(&feed, 0, 10).unwrap();
        let id_of = |title: &str| rows.iter().find(|r| r.title == title).unwrap().id;
        library.set_starred(id_of("Alpha"), true).unwrap();
        library.set_starred(id_of("Gamma"), true).unwrap(); // no web link: not exportable
        // Beta is not starred: not exportable either.

        let items = library.starred_ferrico_items().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].url, "https://x.example/a");
        assert_eq!(items[0].title, "Alpha");
        assert_eq!(items[0].description.as_deref(), Some("Alpha body"));
        assert_eq!(items[0].feed_url, None);
        library.close().unwrap();
    }

    #[test]
    fn count_new_articles_counts_only_the_view_and_the_time_bound() {
        let (_root, library) = library_with_feed(); // Feed 1 in Folder 1
        library
            .import_opml(&[OpmlFeed {
                url: "https://y.example/feed".into(),
                title: "Y".into(),
                site_url: None,
                folder: None,
            }])
            .unwrap(); // Feed 2 at the top level
        let insert = |feed_id: i64, identity: &str, first_seen: i64| {
            library
                .conn()
                .execute(
                    "INSERT INTO article (feed_id, identity, title, content_text, first_seen_at, article_date)
                     VALUES (?1, ?2, ?2, 'x', ?3, ?3)",
                    rusqlite::params![feed_id, identity, first_seen],
                )
                .unwrap();
        };
        insert(1, "f-old", 100);
        insert(1, "f-new", 500);
        insert(2, "top-new", 500);

        let folder = ListQuery {
            view: View::Folder { id: 1 },
            sort: Sort::NewestFirst,
            search: None,
            with_lead_image: false,
        };
        let all = ListQuery {
            view: View::AllUnread,
            ..folder.clone()
        };
        let feed2 = ListQuery {
            view: View::Feed { id: 2 },
            ..folder.clone()
        };

        // Reading the Folder: only the new Article of its own Feed counts, not the top-level one.
        assert_eq!(library.count_new_articles(&folder, 400).unwrap(), 1);
        assert_eq!(library.count_new_articles(&folder, 50).unwrap(), 2);
        assert_eq!(library.count_new_articles(&folder, 600).unwrap(), 0);
        // All Unread sees both new Articles; the other Feed's View only its own.
        assert_eq!(library.count_new_articles(&all, 400).unwrap(), 2);
        assert_eq!(library.count_new_articles(&feed2, 400).unwrap(), 1);
        // A new Article that is already Read is not in All Unread.
        library
            .conn()
            .execute(
                "UPDATE article SET is_read = 1 WHERE identity = 'top-new'",
                [],
            )
            .unwrap();
        assert_eq!(library.count_new_articles(&all, 400).unwrap(), 1);
        library.close().unwrap();
    }

    #[test]
    fn view_input_rows_and_article_index_follow_the_views_sort() {
        let (_root, library) = library_with_feed();
        library
            .apply_fetch(
                1,
                fetched(vec![
                    entry("a", "Alpha", Some(1_700_000_000)),
                    entry("b", "Beta", Some(1_700_000_100)),
                    entry("c", "Gamma", Some(1_700_000_200)),
                ]),
            )
            .unwrap();
        let feed = ListQuery {
            view: View::Feed { id: 1 },
            sort: Sort::NewestFirst,
            search: None,
            with_lead_image: false,
        };
        let rows = library.list_view_input(&feed, false, 2).unwrap();
        assert_eq!(
            rows.iter().map(|r| r.title.as_str()).collect::<Vec<_>>(),
            ["Gamma", "Beta"]
        );
        // Read-only input, no offset: unread_only adds the All Unread filter.
        let all = ListQuery {
            view: View::AllUnread,
            ..feed.clone()
        };
        library.set_read(rows[1].id, true).unwrap();
        assert_eq!(library.list_view_input(&all, true, 10).unwrap().len(), 2);
        assert_eq!(library.list_view_input(&all, false, 10).unwrap().len(), 2);
        let starred = ListQuery {
            view: View::Starred,
            ..feed.clone()
        };
        assert_eq!(
            library.list_view_input(&starred, true, 10).unwrap().len(),
            0
        );

        // The index is the position in the sorted list, like a list click.
        let gamma = rows[0].id;
        let beta = rows[1].id;
        let alpha = library
            .list_articles(&feed, 2, 1)
            .unwrap()
            .pop()
            .unwrap()
            .id;
        assert_eq!(library.article_index(&feed, gamma).unwrap(), Some(0));
        assert_eq!(library.article_index(&feed, beta).unwrap(), Some(1));
        assert_eq!(library.article_index(&feed, alpha).unwrap(), Some(2));
        let oldest = ListQuery {
            sort: Sort::OldestFirst,
            ..feed.clone()
        };
        assert_eq!(library.article_index(&oldest, alpha).unwrap(), Some(0));
        assert_eq!(library.article_index(&oldest, gamma).unwrap(), Some(2));
        // Unknown id, or an Article outside the View (read in All Unread): no position.
        assert_eq!(library.article_index(&feed, 999_999).unwrap(), None);
        assert_eq!(library.article_index(&all, beta).unwrap(), None);
        library.close().unwrap();
    }

    #[test]
    fn enclosures_round_trip_with_metadata() {
        // The Archivist (Henrik) checks episode length at a glance; the Offline Reader (Paul)
        // relies on the download staying a plain local link.
        let (_root, library) = library_with_feed();
        let mut e = entry("a", "Alpha", None);
        e.enclosures = vec![
            ParsedEnclosure {
                url: "https://x.example/ep12.mp3".into(),
                player_url: None,
                mime_type: Some("audio/mpeg".into()),
                length: Some(12_000_000),
                duration_secs: Some(754),
                kind: EnclosureKind::Audio,
            },
            ParsedEnclosure {
                url: "https://x.example/watch?v=1".into(),
                player_url: Some("https://x.example/watch?v=1".into()),
                mime_type: None,
                length: None,
                duration_secs: None,
                kind: EnclosureKind::Document,
            },
        ];
        library.apply_fetch(1, fetched(vec![e])).unwrap();
        let rows = library
            .list_articles(
                &ListQuery {
                    view: View::AllUnread,
                    sort: Sort::NewestFirst,
                    search: None,
                    with_lead_image: false,
                },
                0,
                10,
            )
            .unwrap();
        let detail = library.article(rows[0].id).unwrap();
        assert_eq!(detail.enclosures.len(), 2);
        assert_eq!(
            detail.enclosures[0],
            Enclosure {
                url: "https://x.example/ep12.mp3".into(),
                mime_type: Some("audio/mpeg".into()),
                length: Some(12_000_000),
                duration_secs: Some(754),
                kind: EnclosureKind::Audio,
                player_url: None,
            }
        );
        assert_eq!(detail.enclosures[1].kind, EnclosureKind::Document);
        assert_eq!(
            detail.enclosures[1].player_url.as_deref(),
            Some("https://x.example/watch?v=1")
        );
        library.close().unwrap();
    }

    #[test]
    fn mark_all_read_is_undoable_and_search_works() {
        let (_root, library) = library_with_feed();
        library
            .apply_fetch(
                1,
                fetched(vec![
                    entry("a", "Spinnfäden", None),
                    entry("b", "Honey", None),
                ]),
            )
            .unwrap();
        let all = ListQuery {
            view: View::AllUnread,
            sort: Sort::NewestFirst,
            search: None,
            with_lead_image: false,
        };
        let ids = library.mark_all_read(&all).unwrap();
        assert_eq!(ids.len(), 2);
        assert_eq!(library.count_articles(&all).unwrap(), 0);
        library.mark_unread(&ids).unwrap();
        assert_eq!(library.count_articles(&all).unwrap(), 2);

        let search = |s: &str| ListQuery {
            view: View::Search {
                feed: None,
                folder: None,
                since: None,
                until: None,
                fts: false,
            },
            sort: Sort::NewestFirst,
            search: Some(s.into()),
            with_lead_image: false,
        };
        assert_eq!(
            library.count_articles(&search("spinn")).unwrap(),
            1,
            "prefix + diacritics"
        );
        assert_eq!(
            library.count_articles(&search("hon bod")).unwrap(),
            1,
            "all terms"
        );
        assert_eq!(
            library.count_articles(&search("\"); DROP")).unwrap(),
            0,
            "input is escaped"
        );

        // Spec "Search": scoped to everything, a Folder or a Feed.
        let feed: i64 = library
            .conn()
            .query_row("SELECT feed_id FROM article LIMIT 1", [], |r| r.get(0))
            .unwrap();
        let scoped = |feed: Option<i64>, folder: Option<i64>| ListQuery {
            view: View::Search {
                feed,
                folder,
                since: None,
                until: None,
                fts: false,
            },
            ..search("spinn")
        };
        assert_eq!(
            library.count_articles(&scoped(Some(feed), None)).unwrap(),
            1
        );
        assert_eq!(
            library
                .count_articles(&scoped(Some(feed + 99), None))
                .unwrap(),
            0,
            "another Feed"
        );
        assert_eq!(
            library.count_articles(&scoped(None, Some(99))).unwrap(),
            0,
            "a Folder without that Feed"
        );
        let wire: View = serde_json::from_str(r#"{"kind":"search"}"#).unwrap();
        assert!(
            matches!(
                wire,
                View::Search {
                    feed: None,
                    folder: None,
                    ..
                }
            ),
            "unscoped on the wire"
        );
        library.close().unwrap();
    }
}

/// Edge cases around the Article Date rules, FTS query building and view filters.
#[cfg(test)]
mod edge_tests {
    use super::*;
    use crate::feeds::FetchResult;
    use crate::library::DIR_NAME;
    use crate::opml::OpmlFeed;
    use crate::parse::{ParsedEnclosure, ParsedEntry, ParsedFeed};

    fn entry(identity: &str, title: &str, published_at: Option<i64>) -> ParsedEntry {
        ParsedEntry {
            identity: identity.into(),
            url: Some(format!("https://x.example/{identity}")),
            title: title.into(),
            author: None,
            content_html: format!("<p>{title}</p>"),
            content_text: title.into(),
            excerpt: title.into(),
            published_at,
            images: vec![],
            lead_image: None,
            enclosures: vec![],
            video: None,
        }
    }

    fn fetched(entries: Vec<ParsedEntry>) -> FetchResult {
        FetchResult::Fetched {
            feed: ParsedFeed {
                title: None,
                site_url: None,
                entries,
            },
            etag: None,
            last_modified: None,
        }
    }

    fn library_with_feed() -> (tempfile::TempDir, Library) {
        let root = tempfile::tempdir().unwrap();
        let library = Library::create(&root.path().join(DIR_NAME)).unwrap();
        library
            .import_opml(&[OpmlFeed {
                url: "https://x.example/feed".into(),
                title: "X".into(),
                site_url: None,
                folder: None,
            }])
            .unwrap();
        (root, library)
    }

    #[test]
    fn article_date_boundaries() {
        let now = 1_800_000_000;
        assert_eq!(
            article_date(Some(EARLIEST_PLAUSIBLE), now),
            EARLIEST_PLAUSIBLE,
            "the boundary itself is plausible"
        );
        assert_eq!(
            article_date(Some(EARLIEST_PLAUSIBLE - 1), now),
            now,
            "one second before 1995 is bogus"
        );
        assert_eq!(
            article_date(Some(now), now),
            now,
            "exactly first-seen is allowed"
        );
        assert_eq!(article_date(Some(now + 1), now), now, "future is clamped");
    }

    #[test]
    fn fts_query_builds_a_safe_prefix_query() {
        assert_eq!(fts_query(""), "\"\"");
        assert_eq!(fts_query("   "), "\"\"");
        assert_eq!(fts_query("hello"), "\"hello\"*");
        assert_eq!(fts_query("hello  world"), "\"hello\"* \"world\"*");
        assert_eq!(
            fts_query("he\"llo; DROP TABLE x--"),
            "\"hello\"* \"DROP\"* \"TABLE\"* \"x\"*",
            "quotes, punctuation and SQL keywords become plain terms"
        );
        assert_eq!(fts_query("café"), "\"café\"*", "unicode letters are kept");
    }

    #[test]
    fn today_view_and_the_lead_image_filter() {
        let (_root, library) = library_with_feed();
        let now = crate::lock::now();
        let mut with_image = entry("img", "With image", Some(now - 100));
        with_image.lead_image = Some("https://x.example/p.png".into());
        with_image.images = vec!["https://x.example/p.png".into()];
        library
            .apply_fetch(
                1,
                fetched(vec![
                    with_image,
                    entry("old", "Old", Some(1_000_000_000)),
                    entry("fresh", "Fresh", None),
                ]),
            )
            .unwrap();

        let today = ListQuery {
            view: View::Today { since: now - 200 },
            sort: Sort::NewestFirst,
            search: None,
            with_lead_image: false,
        };
        let titles: Vec<_> = library
            .list_articles(&today, 0, 50)
            .unwrap()
            .into_iter()
            .map(|r| r.title)
            .collect();
        assert_eq!(titles, ["Fresh", "With image"], "only today's Articles");

        let gallery = ListQuery {
            with_lead_image: true,
            ..today
        };
        let rows = library.list_articles(&gallery, 0, 50).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].title, "With image");
        assert!(rows[0].lead_image.is_some());
        library.close().unwrap();
    }

    #[test]
    fn article_detail_carries_enclosures_and_a_missing_id_is_not_found() {
        let (_root, library) = library_with_feed();
        let mut e = entry("pod", "Podcast", None);
        e.enclosures = vec![ParsedEnclosure {
            url: "https://x.example/ep.mp3".into(),
            mime_type: Some("audio/mpeg".into()),
            length: Some(42),
            duration_secs: None,
            kind: crate::parse::EnclosureKind::Audio,
            player_url: None,
        }];
        library.apply_fetch(1, fetched(vec![e])).unwrap();

        let detail = library.article(1).unwrap();
        assert_eq!(detail.enclosures.len(), 1);
        assert_eq!(detail.enclosures[0].url, "https://x.example/ep.mp3");
        assert_eq!(detail.enclosures[0].length, Some(42));

        assert!(matches!(library.article(999), Err(Error::NotFound)));
        library.close().unwrap();
    }

    #[test]
    fn mark_all_read_on_an_already_read_view_returns_no_ids() {
        let (_root, library) = library_with_feed();
        library
            .apply_fetch(1, fetched(vec![entry("a", "A", None)]))
            .unwrap();
        let all = ListQuery {
            view: View::AllUnread,
            sort: Sort::NewestFirst,
            search: None,
            with_lead_image: false,
        };
        library.set_read(1, true).unwrap();
        assert!(library.mark_all_read(&all).unwrap().is_empty());
        library.close().unwrap();
    }

    #[test]
    fn search_prefers_the_feed_scope_when_both_are_set() {
        let (_root, library) = library_with_feed();
        library
            .apply_fetch(1, fetched(vec![entry("a", "Spinnfäden", None)]))
            .unwrap();
        let q = ListQuery {
            view: View::Search {
                feed: Some(1),
                folder: Some(999),
                since: None,
                until: None,
                fts: false,
            },
            sort: Sort::NewestFirst,
            search: Some("spinn".into()),
            with_lead_image: false,
        };
        assert_eq!(
            library.count_articles(&q).unwrap(),
            1,
            "the Feed scope wins over the Folder scope"
        );
        library.close().unwrap();
    }

    // #122: an Assistant-generated search runs its FTS5 expression as written, but an invalid
    // one falls back to the escaped plain-text query, and the date range bounds the Article Date.
    fn search_query(
        search: &str,
        feed: Option<i64>,
        folder: Option<i64>,
        since: Option<i64>,
        until: Option<i64>,
        fts: bool,
    ) -> ListQuery {
        ListQuery {
            view: View::Search {
                feed,
                folder,
                since,
                until,
                fts,
            },
            sort: Sort::NewestFirst,
            search: Some(search.into()),
            with_lead_image: false,
        }
    }

    #[test]
    fn raw_fts_search_runs_the_expression_as_written() {
        let (_root, library) = library_with_feed();
        library
            .apply_fetch(
                1,
                fetched(vec![
                    entry("a", "SQLite WAL mode", Some(1_700_000_000)),
                    entry("b", "Honey harvest", Some(1_600_000_000)),
                ]),
            )
            .unwrap();
        // A column filter only works as a raw expression: escaped, "title" and "wal" would
        // both have to appear as words, and no Article contains the word "title".
        assert_eq!(
            library
                .count_articles(&search_query("title:wal", None, None, None, None, false))
                .unwrap(),
            0,
            "plain text never becomes an FTS column filter"
        );
        assert_eq!(
            library
                .count_articles(&search_query("title:wal", None, None, None, None, true))
                .unwrap(),
            1,
            "the raw FTS expression is used as written"
        );
        assert_eq!(
            library
                .count_articles(&search_query(
                    "\"wal\"* NOT honey",
                    None,
                    None,
                    None,
                    None,
                    true
                ))
                .unwrap(),
            1
        );
        library.close().unwrap();
    }

    #[test]
    fn invalid_raw_fts_falls_back_to_plain_text_search() {
        let (_root, library) = library_with_feed();
        library
            .apply_fetch(
                1,
                fetched(vec![
                    entry("a", "SQLite WAL mode", Some(1_700_000_000)),
                    entry("b", "Honey harvest", Some(1_600_000_000)),
                ]),
            )
            .unwrap();
        // Unbalanced quote: fts5 rejects it, so the words are searched as plain text.
        assert_eq!(
            library
                .count_articles(&search_query("\"wal", None, None, None, None, true))
                .unwrap(),
            1,
            "the fallback still finds the Article"
        );
        assert_eq!(
            library
                .count_articles(&search_query("wal AND (", None, None, None, None, true))
                .unwrap(),
            0,
            "AND and ( are not words in these Articles, so the fallback matches nothing"
        );
        library.close().unwrap();
    }

    #[test]
    fn search_date_range_bounds_the_article_date() {
        let (_root, library) = library_with_feed();
        library
            .apply_fetch(
                1,
                fetched(vec![
                    entry("a", "Old post", Some(1_600_000_000)), // 2020-09
                    entry("b", "New post", Some(1_700_000_000)), // 2023-11
                ]),
            )
            .unwrap();
        let count = |since: Option<i64>, until: Option<i64>| {
            library
                .count_articles(&search_query("post", None, None, since, until, false))
                .unwrap()
        };
        assert_eq!(count(None, None), 2);
        assert_eq!(count(Some(1_650_000_000), None), 1, "since only");
        assert_eq!(count(None, Some(1_650_000_000)), 1, "until only");
        assert_eq!(count(Some(1_650_000_000), Some(1_750_000_000)), 1);
        assert_eq!(count(Some(1_750_000_000), None), 0);
        // The range combines with a Feed or Folder scope.
        assert_eq!(
            library
                .count_articles(&search_query(
                    "post",
                    Some(1),
                    None,
                    Some(1_650_000_000),
                    None,
                    false
                ))
                .unwrap(),
            1
        );
        library
            .import_opml(&[OpmlFeed {
                url: "https://y.example/feed".into(),
                title: "Y".into(),
                site_url: None,
                folder: Some("F".into()),
            }])
            .unwrap();
        let folder_id: i64 = library
            .conn()
            .query_row("SELECT id FROM folder WHERE name = 'F'", [], |r| r.get(0))
            .unwrap();
        library.move_feed(1, Some(folder_id)).unwrap();
        assert_eq!(
            library
                .count_articles(&search_query(
                    "post",
                    None,
                    Some(folder_id),
                    None,
                    Some(1_650_000_000),
                    false
                ))
                .unwrap(),
            1,
            "the Folder scope holds the Feed"
        );
        library.close().unwrap();
    }
}
