//! Library health: stale Feeds and empty Folders.
//!
//! A Feed can be healthy (fetches fine) yet stale — it has published nothing in a long time.
//! This module provides queries to find stale Feeds and empty Folders for the Library Health
//! dialog (issue #153).

use serde::{Deserialize, Serialize};

use crate::{Library, Result};

/// Default staleness threshold in seconds (6 months).
pub const DEFAULT_STALE_SECONDS: i64 = 6 * 30 * 24 * 60 * 60;

/// A Feed's health information for the health dialog.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedHealth {
    pub id: i64,
    pub title: String,
    /// The Folder this Feed is in, if any.
    pub folder_id: Option<i64>,
    pub folder_name: Option<String>,
    /// Unix seconds of the Feed's last successful fetch.
    pub last_success_at: Option<i64>,
    /// Unix seconds of the newest Article's Article Date in this Feed, if any.
    pub newest_article_date: Option<i64>,
    /// Number of Articles in this Feed.
    pub article_count: i64,
    /// Whether this Feed is currently broken (has a last_error).
    pub is_broken: bool,
    /// The Feed's last error message, if any.
    pub last_error: Option<String>,
    pub site_url: Option<String>,
    pub unread: i64,
    /// Media key of the cached favicon; null until one is cached.
    pub favicon: Option<String>,
}

/// An empty Folder for the health dialog. `position` lets an undo put it back where it was.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmptyFolder {
    pub id: i64,
    pub name: String,
    pub position: i64,
}

/// A group of Feeds that look like duplicates: same title (case-insensitive) or same site_url.
/// The UI shows them so the user can unsubscribe from the redundant ones.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    /// Why these Feeds are grouped: "title" or "site_url".
    pub reason: String,
    /// The shared title or site_url that caused the grouping.
    pub key: String,
    /// The Feeds in this group, with their health info.
    pub feeds: Vec<FeedHealth>,
}

/// Staleness check result for a Feed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Staleness {
    /// Feed has zero Articles.
    ZeroArticles,
    /// Feed's newest Article is older than the threshold.
    Stale,
    /// Feed has recent Articles (not stale).
    Fresh,
}

impl FeedHealth {
    /// Classify this Feed's staleness given a threshold.
    pub fn staleness(&self, threshold_seconds: i64) -> Staleness {
        if self.article_count == 0 {
            return Staleness::ZeroArticles;
        }
        match self.newest_article_date {
            None => Staleness::ZeroArticles,
            Some(date) => {
                let now = crate::lock::now();
                if now - date >= threshold_seconds {
                    Staleness::Stale
                } else {
                    Staleness::Fresh
                }
            }
        }
    }
}

impl Library {
    /// Get health information for all Feeds that might be stale or have zero Articles.
    /// Returns Feeds ordered by their Folder (if any) and then by title.
    pub fn feed_health(&self) -> Result<Vec<FeedHealth>> {
        let conn = self.conn();
        let feeds: Vec<FeedHealth> = conn
            .prepare(
                "SELECT
                    f.id,
                    f.title,
                    f.folder_id,
                    f.last_success_at,
                    f.last_error,
                    f.site_url,
                    f.favicon_hash,
                    (
                        SELECT max(a.article_date)
                        FROM article a
                        WHERE a.feed_id = f.id
                    ) AS newest_article_date,
                    (
                        SELECT count(*)
                        FROM article a
                        WHERE a.feed_id = f.id
                    ) AS article_count,
                    (
                        SELECT count(*)
                        FROM article a
                        WHERE a.feed_id = f.id AND a.is_read = 0
                    ) AS unread_count,
                    (
                        SELECT m.hash
                        FROM media m
                        WHERE m.hash = f.favicon_hash
                    ) AS favicon
                FROM feed f
                ORDER BY
                    CASE WHEN f.folder_id IS NULL THEN 0 ELSE 1 END,
                    f.folder_id,
                    f.position,
                    f.title COLLATE NOCASE",
            )?
            .query_map([], |r| {
                Ok(FeedHealth {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    folder_id: r.get(2)?,
                    folder_name: None,
                    last_success_at: r.get(3)?,
                    newest_article_date: r.get(7)?,
                    article_count: r.get(8)?,
                    is_broken: r.get::<_, Option<String>>(4)?.is_some(),
                    last_error: r.get(4)?,
                    site_url: r.get(5)?,
                    unread: r.get(9)?,
                    favicon: r.get(10)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;

        // Now fetch folder names and attach them
        let folder_names: std::collections::HashMap<i64, String> = conn
            .prepare("SELECT id, name FROM folder")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?
            .into_iter()
            .collect();

        Ok(feeds
            .into_iter()
            .map(|mut f| {
                f.folder_name = f.folder_id.and_then(|id| folder_names.get(&id).cloned());
                f
            })
            .collect())
    }

    /// Get all empty Folders (Folders with no Feeds).
    pub fn empty_folders(&self) -> Result<Vec<EmptyFolder>> {
        let conn = self.conn();
        Ok(conn
            .prepare(
                "SELECT f.id, f.name, f.position
                 FROM folder f
                 WHERE NOT EXISTS (SELECT 1 FROM feed WHERE folder_id = f.id)
                 ORDER BY f.position, f.name COLLATE NOCASE",
            )?
            .query_map([], |r| {
                Ok(EmptyFolder {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    position: r.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?)
    }

    /// Removes every empty Folder in one step and returns them, for `restore_folders`. Feeds are
    /// never touched: an empty Folder has none.
    pub fn remove_empty_folders(&self) -> Result<Vec<EmptyFolder>> {
        let tx = self.conn().unchecked_transaction()?;
        let removed = {
            let mut stmt = tx.prepare(
                "SELECT id, name, position FROM folder
                 WHERE NOT EXISTS (SELECT 1 FROM feed WHERE folder_id = folder.id)
                 ORDER BY position, name COLLATE NOCASE",
            )?;
            stmt.query_map([], |r| {
                Ok(EmptyFolder {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    position: r.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?
        };
        for folder in &removed {
            tx.execute("DELETE FROM folder WHERE id = ?1", [folder.id])?;
        }
        tx.commit()?;
        Ok(removed)
    }

    /// Undo for `remove_empty_folders`: puts the Folders back with their id, name and position.
    /// A Folder whose name exists again by now is skipped, so an undo never duplicates one.
    pub fn restore_folders(&self, folders: &[EmptyFolder]) -> Result<()> {
        let tx = self.conn().unchecked_transaction()?;
        for folder in folders {
            let taken: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM folder WHERE name = ?1 COLLATE NOCASE)",
                [&folder.name],
                |r| r.get(0),
            )?;
            if taken {
                continue;
            }
            // Keep the id when it is still free, so the sidebar and selection see the same Folder.
            tx.execute(
                "INSERT INTO folder (id, name, position)
                 VALUES ((SELECT CASE WHEN EXISTS (SELECT 1 FROM folder WHERE id = ?1)
                                 THEN NULL ELSE ?1 END), ?2, ?3)",
                rusqlite::params![folder.id, folder.name, folder.position],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Get all stale Feeds based on a threshold.
    /// A Feed is stale if:
    /// - It has zero Articles, OR
    /// - Its newest Article is older than `threshold_seconds`
    pub fn stale_feeds(&self, threshold_seconds: i64) -> Result<Vec<FeedHealth>> {
        let all = self.feed_health()?;
        Ok(all
            .into_iter()
            .filter(|f| f.staleness(threshold_seconds) != Staleness::Fresh)
            .collect())
    }

    /// Get Feeds with zero Articles.
    pub fn zero_article_feeds(&self) -> Result<Vec<FeedHealth>> {
        let all = self.feed_health()?;
        Ok(all.into_iter().filter(|f| f.article_count == 0).collect())
    }

    /// Count stale Feeds, zero-Article Feeds, and empty Folders.
    pub fn health_counts(&self, threshold_seconds: i64) -> Result<(usize, usize, usize)> {
        let stale = self.stale_feeds(threshold_seconds)?;
        let zero_article = self.zero_article_feeds()?;
        let empty = self.empty_folders()?;
        // Zero-article Feeds are also counted as stale, so we need to be careful
        // The dialog shows stale (including zero-article) + empty folders separately
        // But for the menu count, we want total items that would appear
        let stale_only: usize = stale.iter().filter(|f| f.article_count > 0).count();
        let zero_count = zero_article.len();
        let empty_count = empty.len();
        Ok((stale_only + zero_count, zero_count, empty_count))
    }

    /// Find groups of Feeds that look like duplicates: same title (case-insensitive) or same
    /// site_url. Returns groups with at least 2 Feeds each, ordered by group size descending.
    pub fn duplicate_feeds(&self) -> Result<Vec<DuplicateGroup>> {
        let all = self.feed_health()?;
        let mut groups: Vec<DuplicateGroup> = Vec::new();

        // Group by title (case-insensitive)
        let mut by_title: std::collections::HashMap<String, Vec<FeedHealth>> =
            std::collections::HashMap::new();
        for feed in &all {
            let key = feed.title.to_lowercase();
            by_title.entry(key).or_default().push(feed.clone());
        }
        for (_title_lower, feeds) in by_title {
            if feeds.len() >= 2 {
                let key = feeds[0].title.clone();
                groups.push(DuplicateGroup {
                    reason: "title".into(),
                    key,
                    feeds,
                });
            }
        }

        // Group by site_url (only feeds that have one)
        let mut by_site: std::collections::HashMap<String, Vec<FeedHealth>> =
            std::collections::HashMap::new();
        for feed in &all {
            if let Some(site_url) = &feed.site_url {
                by_site
                    .entry(site_url.clone())
                    .or_default()
                    .push(feed.clone());
            }
        }
        for (site_url, feeds) in by_site {
            if feeds.len() >= 2 {
                groups.push(DuplicateGroup {
                    reason: "site_url".into(),
                    key: site_url,
                    feeds,
                });
            }
        }

        // Sort by group size descending, then by reason
        groups.sort_by(|a, b| {
            b.feeds
                .len()
                .cmp(&a.feeds.len())
                .then(a.reason.cmp(&b.reason))
        });
        Ok(groups)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::DIR_NAME;

    fn opml_feed(url: &str, folder: Option<&str>) -> crate::opml::OpmlFeed {
        crate::opml::OpmlFeed {
            url: url.into(),
            title: url.trim_start_matches("https://").into(),
            site_url: None,
            folder: folder.map(Into::into),
        }
    }

    #[test]
    fn feed_health_returns_all_feeds_with_article_stats() {
        let root = tempfile::tempdir().unwrap();
        let library = Library::create(&root.path().join(DIR_NAME)).unwrap();
        library
            .import_opml(&[
                opml_feed("https://a.example", Some("Tech")),
                opml_feed("https://b.example", None),
            ])
            .unwrap();

        let conn = library.conn();
        // Add some Articles
        conn.execute(
            "INSERT INTO article (feed_id, identity, title, first_seen_at, article_date, is_read)
             VALUES (1, 'a1', 'Article 1', 100, 1000, 0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO article (feed_id, identity, title, first_seen_at, article_date, is_read)
             VALUES (1, 'a2', 'Article 2', 200, 2000, 0)",
            [],
        )
        .unwrap();
        // Feed 2 has no Articles

        let health = library.feed_health().unwrap();
        assert_eq!(health.len(), 2);

        let feed_a = health.iter().find(|f| f.id == 1).unwrap();
        assert_eq!(feed_a.title, "a.example");
        assert_eq!(feed_a.folder_name.as_deref(), Some("Tech"));
        assert_eq!(feed_a.article_count, 2);
        assert_eq!(feed_a.newest_article_date, Some(2000));
        assert!(!feed_a.is_broken);

        let feed_b = health.iter().find(|f| f.id == 2).unwrap();
        assert_eq!(feed_b.title, "b.example");
        assert_eq!(feed_b.folder_name, None);
        assert_eq!(feed_b.article_count, 0);
        assert_eq!(feed_b.newest_article_date, None);
    }

    #[test]
    fn empty_folders_returns_folders_with_no_feeds() {
        let root = tempfile::tempdir().unwrap();
        let library = Library::create(&root.path().join(DIR_NAME)).unwrap();
        library
            .import_opml(&[
                opml_feed("https://a.example", Some("Tech")),
                opml_feed("https://b.example", Some("News")),
            ])
            .unwrap();

        // Add an empty Folder
        library
            .conn()
            .execute(
                "INSERT INTO folder (name, position) VALUES ('Empty', 10)",
                [],
            )
            .unwrap();

        let empty = library.empty_folders().unwrap();
        assert_eq!(empty.len(), 1);
        assert_eq!(empty[0].name, "Empty");

        // Tech and News have Feeds, so they're not empty
        let non_empty: Vec<String> = empty.iter().map(|f| f.name.clone()).collect();
        assert!(!non_empty.contains(&"Tech".to_string()));
        assert!(!non_empty.contains(&"News".to_string()));
    }

    #[test]
    fn remove_empty_folders_removes_only_empty_ones() {
        let root = tempfile::tempdir().unwrap();
        let library = Library::create(&root.path().join(DIR_NAME)).unwrap();
        library
            .import_opml(&[
                opml_feed("https://a.example", Some("Tech")),
                opml_feed("https://b.example", Some("News")),
            ])
            .unwrap();

        // Add an empty Folder
        library
            .conn()
            .execute(
                "INSERT INTO folder (name, position) VALUES ('Empty', 10)",
                [],
            )
            .unwrap();

        let removed = library.remove_empty_folders().unwrap();
        assert_eq!(removed.len(), 1);
        assert_eq!(removed[0].name, "Empty");
        assert_eq!(removed[0].position, 10);

        // Tech and News should still exist
        let folders = library.empty_folders().unwrap();
        assert_eq!(folders.len(), 0);

        let sidebar = library.sidebar(0).unwrap();
        assert_eq!(sidebar.folders.len(), 2);
        assert!(sidebar.folders.iter().any(|f| f.name == "Tech"));
        assert!(sidebar.folders.iter().any(|f| f.name == "News"));
    }

    // Bug (0.6.0): "Undo" after removing empty Folders only reloaded the dialog; the Folders
    // stayed gone. Undo must put them back exactly, and never duplicate a Folder.
    #[test]
    fn restore_folders_undoes_remove_empty_folders_exactly() {
        let root = tempfile::tempdir().unwrap();
        let library = Library::create(&root.path().join(DIR_NAME)).unwrap();
        library
            .import_opml(&[opml_feed("https://a.example", Some("Tech"))])
            .unwrap();
        let conn = library.conn();
        conn.execute(
            "INSERT INTO folder (id, name, position) VALUES (7, 'Empty', 10), (8, 'Later', 11)",
            [],
        )
        .unwrap();
        let before = library.empty_folders().unwrap();

        let removed = library.remove_empty_folders().unwrap();
        assert!(library.empty_folders().unwrap().is_empty());
        // Meanwhile someone made a Folder named "Later" again: undo must not duplicate it.
        conn.execute("INSERT INTO folder (name) VALUES ('later')", [])
            .unwrap();
        library.restore_folders(&removed).unwrap();

        let after = library.empty_folders().unwrap();
        assert_eq!(after.len(), 2, "Empty is back, Later is not duplicated");
        let empty = after.iter().find(|f| f.name == "Empty").unwrap();
        assert_eq!(*empty, before[0], "same id, name and position");
        let laters: i64 = conn
            .query_row(
                "SELECT count(*) FROM folder WHERE name = 'Later' COLLATE NOCASE",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(laters, 1);
    }

    #[test]
    fn stale_feeds_filters_by_threshold() {
        let root = tempfile::tempdir().unwrap();
        let library = Library::create(&root.path().join(DIR_NAME)).unwrap();
        library
            .import_opml(&[
                opml_feed("https://old.example", None),
                opml_feed("https://recent.example", None),
                opml_feed("https://empty.example", None),
            ])
            .unwrap();

        let conn = library.conn();
        let now = crate::lock::now();
        let old_date = now - (7 * 30 * 24 * 60 * 60);
        let recent_date = now - (3 * 30 * 24 * 60 * 60);
        // Old feed: Article from 7 months ago (older than 6 month threshold)
        conn.execute(
            &format!(
                "INSERT INTO article (feed_id, identity, title, first_seen_at, article_date, is_read)
                 VALUES (1, 'old', 'Old Article', 100, {}, 0)",
                old_date
            ),
            [],
        )
        .unwrap();
        // Recent feed: Article from 3 months ago
        conn.execute(
            &format!(
                "INSERT INTO article (feed_id, identity, title, first_seen_at, article_date, is_read)
                 VALUES (2, 'recent', 'Recent Article', 200, {}, 0)",
                recent_date
            ),
            [],
        )
        .unwrap();
        // Empty feed: no Articles

        // With 6 month threshold
        let stale = library.stale_feeds(6 * 30 * 24 * 60 * 60).unwrap();
        assert_eq!(stale.len(), 2); // old.example and empty.example

        // Check classifications
        for f in &stale {
            if f.title == "old.example" {
                assert_eq!(f.staleness(6 * 30 * 24 * 60 * 60), Staleness::Stale);
            } else if f.title == "empty.example" {
                assert_eq!(f.staleness(6 * 30 * 24 * 60 * 60), Staleness::ZeroArticles);
            }
        }

        // The recent feed should not be stale
        let all_health = library.feed_health().unwrap();
        let recent = all_health
            .iter()
            .find(|f| f.title == "recent.example")
            .unwrap();
        assert_eq!(recent.staleness(6 * 30 * 24 * 60 * 60), Staleness::Fresh);
    }

    #[test]
    fn zero_article_feeds_returns_only_feeds_with_no_articles() {
        let root = tempfile::tempdir().unwrap();
        let library = Library::create(&root.path().join(DIR_NAME)).unwrap();
        library
            .import_opml(&[
                opml_feed("https://empty1.example", None),
                opml_feed("https://empty2.example", None),
                opml_feed("https://has.example", None),
            ])
            .unwrap();

        let conn = library.conn();
        conn.execute(
            "INSERT INTO article (feed_id, identity, title, first_seen_at, article_date, is_read)
             VALUES (3, 'a1', 'Article', 100, 1000, 0)",
            [],
        )
        .unwrap();

        let zero = library.zero_article_feeds().unwrap();
        assert_eq!(zero.len(), 2);
        assert!(zero.iter().all(|f| f.article_count == 0));
    }

    #[test]
    fn health_counts_returns_correct_totals() {
        let root = tempfile::tempdir().unwrap();
        let library = Library::create(&root.path().join(DIR_NAME)).unwrap();
        library
            .import_opml(&[
                opml_feed("https://old.example", None),
                opml_feed("https://recent.example", None),
                opml_feed("https://empty.example", None),
            ])
            .unwrap();

        let conn = library.conn();
        let now = crate::lock::now();
        let old_date = now - (7 * 30 * 24 * 60 * 60);
        let recent_date = now - (3 * 30 * 24 * 60 * 60);
        // Old feed
        conn.execute(
            &format!(
                "INSERT INTO article (feed_id, identity, title, first_seen_at, article_date, is_read)
                 VALUES (1, 'old', 'Old', 100, {}, 0)",
                old_date
            ),
            [],
        )
        .unwrap();
        // Recent feed
        conn.execute(
            &format!(
                "INSERT INTO article (feed_id, identity, title, first_seen_at, article_date, is_read)
                 VALUES (2, 'recent', 'Recent', 200, {}, 0)",
                recent_date
            ),
            [],
        )
        .unwrap();

        // Add empty Folder
        conn.execute(
            "INSERT INTO folder (name, position) VALUES ('Empty', 10)",
            [],
        )
        .unwrap();

        let (stale_total, zero_count, empty_count) =
            library.health_counts(6 * 30 * 24 * 60 * 60).unwrap();

        // stale_total should be 2 (old.example is stale, empty.example has zero articles)
        assert_eq!(stale_total, 2);
        assert_eq!(zero_count, 1);
        assert_eq!(empty_count, 1);
    }

    #[test]
    fn staleness_classification_works_correctly() {
        let now = crate::lock::now();

        let fresh = FeedHealth {
            id: 1,
            title: "Fresh".to_string(),
            folder_id: None,
            folder_name: None,
            last_success_at: Some(now),
            newest_article_date: Some(now - (30 * 24 * 60 * 60)), // 1 month ago
            article_count: 5,
            is_broken: false,
            last_error: None,
            site_url: None,
            unread: 0,
            favicon: None,
        };
        assert_eq!(fresh.staleness(6 * 30 * 24 * 60 * 60), Staleness::Fresh);

        let stale = FeedHealth {
            id: 2,
            title: "Stale".to_string(),
            folder_id: None,
            folder_name: None,
            last_success_at: Some(now - (7 * 30 * 24 * 60 * 60)),
            newest_article_date: Some(now - (7 * 30 * 24 * 60 * 60)), // 7 months ago
            article_count: 3,
            is_broken: false,
            last_error: None,
            site_url: None,
            unread: 0,
            favicon: None,
        };
        assert_eq!(stale.staleness(6 * 30 * 24 * 60 * 60), Staleness::Stale);

        let zero = FeedHealth {
            id: 3,
            title: "Zero".to_string(),
            folder_id: None,
            folder_name: None,
            last_success_at: None,
            newest_article_date: None,
            article_count: 0,
            is_broken: false,
            last_error: None,
            site_url: None,
            unread: 0,
            favicon: None,
        };
        assert_eq!(
            zero.staleness(6 * 30 * 24 * 60 * 60),
            Staleness::ZeroArticles
        );
    }

    #[test]
    fn duplicate_feeds_finds_same_title_groups() {
        let root = tempfile::tempdir().unwrap();
        let library = Library::create(&root.path().join(DIR_NAME)).unwrap();
        library
            .import_opml(&[
                opml_feed("https://a.example/feed.xml", None),
                opml_feed("https://a.example/feed.json", None),
                opml_feed("https://b.example/feed", None),
            ])
            .unwrap();
        // Rename two feeds to have the same title
        let conn = library.conn();
        conn.execute(
            "UPDATE feed SET title = 'Obsidian Blog' WHERE id IN (1, 2)",
            [],
        )
        .unwrap();

        let groups = library.duplicate_feeds().unwrap();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].reason, "title");
        assert_eq!(groups[0].key, "Obsidian Blog");
        assert_eq!(groups[0].feeds.len(), 2);
    }

    #[test]
    fn duplicate_feeds_finds_same_site_url_groups() {
        let root = tempfile::tempdir().unwrap();
        let library = Library::create(&root.path().join(DIR_NAME)).unwrap();
        library
            .import_opml(&[
                opml_feed("https://obsidian.md/feed.xml", None),
                opml_feed("https://obsidian.md/changelog.xml", None),
                opml_feed("https://other.example/feed", None),
            ])
            .unwrap();
        // Set the same site_url on two feeds
        let conn = library.conn();
        conn.execute(
            "UPDATE feed SET site_url = 'https://obsidian.md/' WHERE id IN (1, 2)",
            [],
        )
        .unwrap();

        let groups = library.duplicate_feeds().unwrap();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].reason, "site_url");
        assert_eq!(groups[0].key, "https://obsidian.md/");
        assert_eq!(groups[0].feeds.len(), 2);
    }

    #[test]
    fn duplicate_feeds_returns_empty_when_no_duplicates() {
        let root = tempfile::tempdir().unwrap();
        let library = Library::create(&root.path().join(DIR_NAME)).unwrap();
        library
            .import_opml(&[
                opml_feed("https://a.example/feed", None),
                opml_feed("https://b.example/feed", None),
                opml_feed("https://c.example/feed", None),
            ])
            .unwrap();

        let groups = library.duplicate_feeds().unwrap();
        assert!(groups.is_empty());
    }

    #[test]
    fn duplicate_feeds_groups_sorted_by_size_descending() {
        let root = tempfile::tempdir().unwrap();
        let library = Library::create(&root.path().join(DIR_NAME)).unwrap();
        library
            .import_opml(&[
                opml_feed("https://a1.example", None),
                opml_feed("https://a2.example", None),
                opml_feed("https://a3.example", None),
                opml_feed("https://b1.example", None),
                opml_feed("https://b2.example", None),
            ])
            .unwrap();
        let conn = library.conn();
        conn.execute(
            "UPDATE feed SET title = 'Group A' WHERE id IN (1, 2, 3)",
            [],
        )
        .unwrap();
        conn.execute("UPDATE feed SET title = 'Group B' WHERE id IN (4, 5)", [])
            .unwrap();

        let groups = library.duplicate_feeds().unwrap();
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0].feeds.len(), 3, "larger group first");
        assert_eq!(groups[1].feeds.len(), 2);
    }
}
