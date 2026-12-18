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

pub fn cron_matches(expression: &str, now: DateTime<Utc>) -> Result<bool, String> {
    let fields: Vec<_> = expression.split_whitespace().collect();
    let values: Vec<u32> = if fields.len() == 5 {
        vec![
            now.minute(),
            now.hour(),
            now.day(),
            now.month(),
            now.weekday().num_days_from_sunday(),
        ]
    } else if fields.len() == 6 {
        vec![
            now.second(),
            now.minute(),
            now.hour(),
            now.day(),
            now.month(),
            now.weekday().num_days_from_sunday(),
        ]
    } else {
        return Err("cron must have 5 or 6 fields".into());
    };
    fields
        .iter()
        .zip(values)
        .try_fold(true, |matched, (field, value)| {
            Ok(matched && field_matches(field, value)?)
        })
}

fn field_matches(field: &str, value: u32) -> Result<bool, String> {
    field.split(',').try_fold(false, |matched, item| {
        let (range, step) = match item.split_once('/') {
            Some((range, step)) => (range, step.parse::<u32>().map_err(|_| "invalid cron step")?),
            None => (item, 1),
        };
        if step == 0 {
            return Err("zero cron step".into());
        }
        let (start, end) = if range == "*" {
            (0, 59)
        } else if let Some((a, b)) = range.split_once('-') {
            (
                a.parse::<u32>().map_err(|_| "invalid cron range")?,
                b.parse::<u32>().map_err(|_| "invalid cron range")?,
            )
        } else {
            let n = range.parse::<u32>().map_err(|_| "invalid cron value")?;
            (n, n)
        };
        Ok(matched || (value >= start && value <= end && (value - start) % step == 0))
    })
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
}
