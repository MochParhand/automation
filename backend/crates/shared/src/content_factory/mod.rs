pub mod providers;

use chrono::{DateTime, FixedOffset, NaiveDateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub const DRIVE_FOLDERS: [&str; 12] = [
    "01_Research",
    "02_Scripts",
    "03_Storyboards",
    "04_Images",
    "05_Raw_Videos",
    "06_Voice_Over",
    "07_Music",
    "08_Rendered",
    "09_Waiting_Approval",
    "10_Ready_To_Publish",
    "11_Published",
    "12_Reports",
];

#[derive(Clone, Copy, Debug, Serialize)]
pub struct ContentPolicy {
    pub mock_mode: bool,
    pub dry_run: bool,
    pub auto_publish: bool,
    pub require_approval: bool,
    pub paid_api_enabled: bool,
}

impl Default for ContentPolicy {
    fn default() -> Self {
        Self {
            mock_mode: true,
            dry_run: true,
            auto_publish: false,
            require_approval: true,
            paid_api_enabled: false,
        }
    }
}

impl ContentPolicy {
    pub fn from_env() -> Self {
        fn flag(name: &str, fallback: bool) -> bool {
            std::env::var(name)
                .ok()
                .and_then(|value| value.parse().ok())
                .unwrap_or(fallback)
        }
        Self {
            mock_mode: flag("MOCK_MODE", true),
            dry_run: flag("DRY_RUN", true),
            auto_publish: flag("AUTO_PUBLISH", false),
            require_approval: flag("REQUIRE_APPROVAL", true),
            paid_api_enabled: flag("PAID_API_ENABLED", false),
        }
    }

    pub fn mock_workflow(self) -> bool {
        self.mock_mode && self.dry_run && self.require_approval && !self.auto_publish
    }

    pub fn allow_paid_provider(self) -> bool {
        !self.mock_mode && !self.dry_run && self.paid_api_enabled
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Platform {
    #[serde(rename = "youtube")]
    YouTube,
    Instagram,
    Facebook,
    #[serde(rename = "tiktok")]
    TikTok,
}

impl Platform {
    pub fn key(&self) -> &'static str {
        match self {
            Self::YouTube => "youtube",
            Self::Instagram => "instagram",
            Self::Facebook => "facebook",
            Self::TikTok => "tiktok",
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct PublishTarget {
    pub platform: Platform,
    pub account_id: Option<Uuid>,
    pub channel_id: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct ContentRequest {
    pub division_id: Uuid,
    pub agent_id: Uuid,
    pub topic: String,
    pub budget_microusd: Option<i64>,
    pub drive_folder_id: Option<String>,
    pub drive_account_id: Option<Uuid>,
    pub publish_at: Option<DateTime<Utc>>,
    pub publish_local: Option<NaiveDateTime>,
    #[serde(default)]
    pub targets: Vec<PublishTarget>,
    pub title: Option<String>,
    pub description: Option<String>,
    pub caption: Option<String>,
    #[serde(default)]
    pub hashtags: Vec<String>,
    pub thumbnail_asset_id: Option<String>,
}

impl ContentRequest {
    pub fn schedule(&self) -> Option<DateTime<Utc>> {
        self.publish_at.or_else(|| {
            self.publish_local.and_then(|local| {
                let jakarta = FixedOffset::east_opt(7 * 60 * 60)?;
                local
                    .and_local_timezone(jakarta)
                    .single()
                    .map(|time| time.to_utc())
            })
        })
    }

    pub fn validate(&mut self) -> Result<(), &'static str> {
        self.topic = self.topic.trim().to_owned();
        if self.topic.is_empty() || self.topic.chars().count() > 400 || self.topic.contains('\0') {
            return Err("Topik harus berisi 1–400 karakter");
        }
        if self.budget_microusd.is_some_and(|value| value < 0) {
            return Err("Anggaran tidak boleh negatif");
        }
        if self.publish_at.is_some() && self.publish_local.is_some() {
            return Err("Pilih publish_at atau publish_local");
        }
        if self.targets.len() > 8 || self.hashtags.len() > 20 {
            return Err("Jumlah tujuan atau hashtag melampaui batas");
        }
        if self.targets.is_empty() {
            self.targets.push(PublishTarget {
                platform: Platform::YouTube,
                account_id: None,
                channel_id: None,
            });
        }
        let fields = [
            (&self.title, 100),
            (&self.description, 5000),
            (&self.caption, 2200),
            (&self.drive_folder_id, 200),
            (&self.thumbnail_asset_id, 200),
        ];
        if fields.into_iter().any(|(value, limit)| {
            value
                .as_ref()
                .is_some_and(|text| text.contains('\0') || text.chars().count() > limit)
        }) || self
            .hashtags
            .iter()
            .any(|text| text.contains('\0') || text.chars().count() > 80)
            || self.targets.iter().any(|target| {
                target
                    .channel_id
                    .as_ref()
                    .is_some_and(|id| id.contains('\0') || id.len() > 200)
            })
        {
            return Err("Metadata konten melampaui batas atau berisi karakter yang tidak didukung");
        }
        Ok(())
    }
}
