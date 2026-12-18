use super::{Tool, ToolContext};
use async_trait::async_trait;
use serde_json::{json, Value};
use std::time::Duration;

pub struct WebSearch {
    client: reqwest::Client,
}

impl WebSearch {
    pub fn new() -> Self {
        Self {
            client: reqwest::Client::new(),
        }
    }

    async fn fetch(&self, endpoint: &str, query: &str) -> anyhow::Result<String> {
        let mut response = self
            .client
            .get(endpoint)
            .query(&[("q", query)])
            .header(
                reqwest::header::USER_AGENT,
                "Mozilla/5.0 (compatible; AICommandCenter/1.0)",
            )
            .timeout(Duration::from_secs(15))
            .send()
            .await?
            .error_for_status()?;
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await? {
            if bytes.len() + chunk.len() > 2_000_000 {
                anyhow::bail!("search response too large");
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }
}

#[async_trait]
impl Tool for WebSearch {
    fn name(&self) -> &'static str {
        "web_search"
    }

    fn description(&self) -> &'static str {
        shared::tools::BUILTIN_TOOLS[0].description
    }

    async fn execute(&self, input: &Value, _context: &ToolContext) -> anyhow::Result<Value> {
        let query = input
            .get("query")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| anyhow::anyhow!("query required"))?;
        if query.chars().count() > 300 {
            anyhow::bail!("query too long");
        }
        let html = self.fetch("https://html.duckduckgo.com/html/", query).await;
        let mut results = html
            .as_ref()
            .map(|body| parse_results(body, "result__a", "result__snippet"))
            .unwrap_or_default();
        if results.is_empty() {
            let lite = self
                .fetch("https://lite.duckduckgo.com/lite/", query)
                .await?;
            results = parse_results(&lite, "result-link", "result-snippet");
        }
        if results.is_empty() {
            anyhow::bail!("search returned no parseable results");
        }
        Ok(json!({"query":query,"results":results}))
    }
}

fn parse_results(html: &str, link_class: &str, snippet_class: &str) -> Vec<Value> {
    let mut results = Vec::new();
    let mut cursor = 0;
    while let Some(link) = find_tag(html, link_class, cursor) {
        cursor = link.end;
        let Some(href) = attr(link.opening, "href") else {
            continue;
        };
        let Some(url) = normalize_url(&href) else {
            continue;
        };
        let title = clean_html(link.inner);
        if title.is_empty() {
            continue;
        }
        let next_link = html[cursor..]
            .find(link_class)
            .map(|offset| cursor + offset)
            .unwrap_or(html.len());
        let snippet = find_tag(html, snippet_class, cursor)
            .filter(|tag| tag.start < next_link)
            .map(|tag| clean_html(tag.inner))
            .unwrap_or_default();
        results.push(json!({"title":title,"url":url,"snippet":snippet}));
        if results.len() == 5 {
            break;
        }
    }
    results
}

struct Tag<'a> {
    start: usize,
    end: usize,
    opening: &'a str,
    inner: &'a str,
}

fn find_tag<'a>(html: &'a str, class: &str, from: usize) -> Option<Tag<'a>> {
    let mut cursor = from;
    while let Some(offset) = html.get(cursor..)?.find(class) {
        let pos = cursor + offset;
        let Some(start) = html[..pos].rfind('<') else {
            return None;
        };
        let Some(open_end_offset) = html[pos..].find('>') else {
            return None;
        };
        let open_end = pos + open_end_offset;
        if start < cursor || html[start..pos].contains('>') {
            cursor = pos + class.len();
            continue;
        }
        let opening = &html[start..=open_end];
        let name = opening[1..]
            .split(|c: char| c.is_whitespace() || c == '>')
            .next()?;
        if name.starts_with('/') || name.is_empty() {
            cursor = pos + class.len();
            continue;
        }
        let close = format!("</{name}>");
        let Some(close_offset) = html[open_end + 1..].find(&close) else {
            cursor = pos + class.len();
            continue;
        };
        let inner_end = open_end + 1 + close_offset;
        return Some(Tag {
            start,
            end: inner_end + close.len(),
            opening,
            inner: &html[open_end + 1..inner_end],
        });
    }
    None
}

fn attr(tag: &str, name: &str) -> Option<String> {
    let needle = format!("{name}=");
    let pos = tag.find(&needle)? + needle.len();
    let quote = tag.get(pos..)?.chars().next()?;
    if quote != '\'' && quote != '"' {
        return None;
    }
    let value_start = pos + quote.len_utf8();
    let value_end = value_start + tag[value_start..].find(quote)?;
    Some(decode_entities(&tag[value_start..value_end]))
}

fn normalize_url(href: &str) -> Option<String> {
    let url = if href.starts_with("//") {
        format!("https:{href}")
    } else {
        href.to_owned()
    };
    let parsed = reqwest::Url::parse(&url).ok()?;
    if !["http", "https"].contains(&parsed.scheme()) {
        return None;
    }
    if parsed
        .domain()
        .is_some_and(|domain| domain.ends_with("duckduckgo.com"))
    {
        if let Some((_, target)) = parsed.query_pairs().find(|(key, _)| key == "uddg") {
            return reqwest::Url::parse(&target).ok().map(|url| url.to_string());
        }
    }
    Some(parsed.to_string())
}

fn clean_html(html: &str) -> String {
    let mut plain = String::new();
    let mut in_tag = false;
    for ch in html.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                plain.push(' ');
            }
            _ if !in_tag => plain.push(ch),
            _ => {}
        }
    }
    decode_entities(&plain)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn decode_entities(input: &str) -> String {
    let mut output = String::new();
    let mut rest = input;
    while let Some(pos) = rest.find('&') {
        output.push_str(&rest[..pos]);
        rest = &rest[pos..];
        if let Some(end) = rest.find(';').filter(|end| *end < 12) {
            let entity = &rest[1..end];
            let decoded = match entity {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" | "#39" => Some('\''),
                "nbsp" => Some(' '),
                _ if entity.starts_with("#x") => u32::from_str_radix(&entity[2..], 16)
                    .ok()
                    .and_then(char::from_u32),
                _ if entity.starts_with('#') => {
                    entity[1..].parse::<u32>().ok().and_then(char::from_u32)
                }
                _ => None,
            };
            if let Some(ch) = decoded {
                output.push(ch);
                rest = &rest[end + 1..];
                continue;
            }
        }
        output.push('&');
        rest = &rest[1..];
    }
    output.push_str(rest);
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_html_results_and_unwraps_redirects() {
        let html = r#"<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fone">One &amp; Two</a><a class="result__snippet">A <b>short</b> snippet.</a></div>"#;
        let results = parse_results(html, "result__a", "result__snippet");
        assert_eq!(results.len(), 1);
        assert_eq!(results[0]["title"], "One & Two");
        assert_eq!(results[0]["url"], "https://example.com/one");
        assert_eq!(results[0]["snippet"], "A short snippet.");
    }
}
