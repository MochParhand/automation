//! Minimal local scheduler used when the upstream crate is unavailable offline.
use chrono::{DateTime, Datelike, Timelike, Utc};
use std::{future::Future, pin::Pin, sync::Arc};
use tokio::time::{sleep, Duration};

type JobFuture = Pin<Box<dyn Future<Output = ()> + Send>>;
type Callback = Arc<dyn Fn() -> JobFuture + Send + Sync>;

pub struct Job {
    expression: String,
    callback: Callback,
}
pub struct JobScheduler {
    jobs: Vec<Job>,
}

impl Job {
    pub fn new_async<F, Fut>(expression: &str, callback: F) -> Result<Self, String>
    where
        F: Fn() -> Fut + Send + Sync + 'static,
        Fut: Future<Output = ()> + Send + 'static,
    {
        cron_matches(expression, Utc::now())?;
        Ok(Self {
            expression: expression.into(),
            callback: Arc::new(move || Box::pin(callback())),
        })
    }
}

impl JobScheduler {
    pub async fn new() -> Result<Self, String> {
        Ok(Self { jobs: Vec::new() })
    }
    pub async fn add(&mut self, job: Job) -> Result<(), String> {
        self.jobs.push(job);
        Ok(())
    }
    pub async fn start(self) -> Result<(), String> {
        for job in self.jobs {
            tokio::spawn(async move {
                let mut last = None;
                loop {
                    let now = Utc::now();
                    let tick = now.timestamp();
                    if last != Some(tick) && cron_matches(&job.expression, now).unwrap_or(false) {
                        last = Some(tick);
                        (job.callback)().await;
                    }
                    sleep(Duration::from_millis(250)).await;
                }
            });
        }
        Ok(())
    }
}

pub fn validate_cron(expression: &str) -> Result<(), String> {
    let fields: Vec<_> = expression.split_whitespace().collect();
    let bounds: &[(u32, u32)] = match fields.len() {
        5 => &[(0, 59), (0, 23), (1, 31), (1, 12), (0, 7)],
        6 => &[(0, 59), (0, 59), (0, 23), (1, 31), (1, 12), (0, 7)],
        _ => return Err("cron must have 5 or 6 fields".into()),
    };
    for (field, &(min, max)) in fields.iter().zip(bounds.iter()) {
        let _ = field_matches(field, min, min, max)?;
    }
    Ok(())
}

pub fn cron_matches(expression: &str, now: DateTime<Utc>) -> Result<bool, String> {
    let fields: Vec<_> = expression.split_whitespace().collect();
    let specs: Vec<(u32, u32, u32)> = if fields.len() == 5 {
        vec![
            (now.minute(), 0, 59),
            (now.hour(), 0, 23),
            (now.day(), 1, 31),
            (now.month(), 1, 12),
            (now.weekday().num_days_from_sunday(), 0, 7),
        ]
    } else if fields.len() == 6 {
        vec![
            (now.second(), 0, 59),
            (now.minute(), 0, 59),
            (now.hour(), 0, 23),
            (now.day(), 1, 31),
            (now.month(), 1, 12),
            (now.weekday().num_days_from_sunday(), 0, 7),
        ]
    } else {
        return Err("cron must have 5 or 6 fields".into());
    };
    let mut all_matched = true;
    for (i, (field, (value, min, max))) in fields.iter().zip(specs).enumerate() {
        let is_dow = i == fields.len() - 1;
        let matched = if is_dow && value == 0 {
            field_matches(field, 0, min, max)? || field_matches(field, 7, min, max)?
        } else {
            field_matches(field, value, min, max)?
        };
        all_matched = all_matched && matched;
    }
    Ok(all_matched)
}

fn field_matches(field: &str, value: u32, min: u32, max: u32) -> Result<bool, String> {
    let mut matched = false;
    for item in field.split(',') {
        if item.is_empty() {
            return Err("empty cron item".into());
        }
        let (range, step) = match item.split_once('/') {
            Some((range, step)) => (range, step.parse::<u32>().map_err(|_| "invalid cron step")?),
            None => (item, 1),
        };
        if step == 0 {
            return Err("zero cron step".into());
        }
        let (start, end) = if range == "*" {
            (min, max)
        } else if let Some((a, b)) = range.split_once('-') {
            let start = a.parse::<u32>().map_err(|_| "invalid cron range")?;
            let end = b.parse::<u32>().map_err(|_| "invalid cron range")?;
            if start > end || start < min || end > max {
                return Err("cron range out of bounds".into());
            }
            (start, end)
        } else {
            let n = range.parse::<u32>().map_err(|_| "invalid cron value")?;
            if n < min || n > max {
                return Err("cron value out of bounds".into());
            }
            (n, n)
        };
        if value >= start && value <= end && (value - start).is_multiple_of(step) {
            matched = true;
        }
    }
    Ok(matched)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_five_and_six_field_expressions() {
        let at = DateTime::parse_from_rfc3339("2026-12-17T10:15:30Z")
            .unwrap()
            .with_timezone(&Utc);
        assert!(cron_matches("15 10 * * *", at).unwrap());
        assert!(cron_matches("30 15 10 * * *", at).unwrap());
        assert!(!cron_matches("0 15 10 * * *", at).unwrap());
        assert!(cron_matches("*/5 10 * * *", at).unwrap());
    }

    #[test]
    fn validates_all_fields_and_calendar_bounds() {
        assert!(validate_cron("0 9 * * 1-5").is_ok());
        assert!(validate_cron("0 0 * * 7").is_ok());
        assert!(validate_cron("99 * * * *").is_err());
        assert!(validate_cron("0 25 * * *").is_err());
        assert!(validate_cron("0 0 0 * *").is_err());
        assert!(validate_cron("0 0 32 * *").is_err());
        assert!(validate_cron("0 0 * 13 *").is_err());
        assert!(validate_cron("0 bad * * *").is_err());
        assert!(cron_matches("59 invalid * * *", Utc::now()).is_err());
    }
}
