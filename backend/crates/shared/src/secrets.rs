use anyhow::{anyhow, Context, Result};
use base64::{engine::general_purpose::STANDARD_NO_PAD, Engine};
use ring::{
    aead, digest,
    rand::{SecureRandom, SystemRandom},
};
use sqlx::{PgPool, Row};
use std::env;
use uuid::Uuid;

const PREFIX: &str = "enc:v1:";

fn key() -> Result<aead::LessSafeKey> {
    let hex = env::var("SECRET_ENCRYPTION_KEY").context("SECRET_ENCRYPTION_KEY must be set")?;
    if hex.len() != 64 {
        return Err(anyhow!("SECRET_ENCRYPTION_KEY must be 64 hex characters"));
    }
    let mut bytes = [0u8; 32];
    for (index, byte) in bytes.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&hex[index * 2..index * 2 + 2], 16)
            .context("SECRET_ENCRYPTION_KEY must be hex")?;
    }
    let key = aead::UnboundKey::new(&aead::AES_256_GCM, &bytes)
        .map_err(|_| anyhow!("invalid encryption key"))?;
    Ok(aead::LessSafeKey::new(key))
}

pub fn validate_key() -> Result<()> {
    key().map(|_| ())
}

pub fn encrypt(value: &str) -> Result<String> {
    let key = key()?;
    let mut nonce = [0u8; 12];
    SystemRandom::new()
        .fill(&mut nonce)
        .map_err(|_| anyhow!("random generator failed"))?;
    let mut data = value.as_bytes().to_vec();
    key.seal_in_place_append_tag(
        aead::Nonce::assume_unique_for_key(nonce),
        aead::Aad::empty(),
        &mut data,
    )
    .map_err(|_| anyhow!("encryption failed"))?;
    let mut output = nonce.to_vec();
    output.extend(data);
    Ok(format!("{PREFIX}{}", STANDARD_NO_PAD.encode(output)))
}

pub fn decrypt(value: &str) -> Result<String> {
    if !value.starts_with(PREFIX) {
        return Ok(value.to_owned());
    }
    let key = key()?;
    let mut data = STANDARD_NO_PAD
        .decode(&value[PREFIX.len()..])
        .context("invalid encrypted secret")?;
    if data.len() < 28 {
        return Err(anyhow!("invalid encrypted secret"));
    }
    let mut nonce = [0u8; 12];
    nonce.copy_from_slice(&data[..12]);
    let plaintext = key
        .open_in_place(
            aead::Nonce::assume_unique_for_key(nonce),
            aead::Aad::empty(),
            &mut data[12..],
        )
        .map_err(|_| anyhow!("secret decryption failed"))?;
    Ok(String::from_utf8(plaintext.to_vec())?)
}

pub async fn encrypt_existing_keys(pool: &PgPool) -> Result<()> {
    let rows = sqlx::query("SELECT id,api_key FROM llm_providers WHERE api_key IS NOT NULL AND api_key NOT LIKE 'enc:v1:%'")
        .fetch_all(pool).await?;
    for row in rows {
        let id: Uuid = row.try_get("id")?;
        let plain: String = row.try_get("api_key")?;
        let encrypted = encrypt(&plain)?;
        sqlx::query("UPDATE llm_providers SET api_key=$2 WHERE id=$1 AND api_key=$3")
            .bind(id)
            .bind(encrypted)
            .bind(plain)
            .execute(pool)
            .await?;
    }
    let encrypted_rows =
        sqlx::query("SELECT api_key FROM llm_providers WHERE api_key LIKE 'enc:v1:%'")
            .fetch_all(pool)
            .await?;
    for row in encrypted_rows {
        let encrypted: String = row.try_get("api_key")?;
        decrypt(&encrypted).context("failed to verify stored provider key")?;
    }
    let plain_bot = sqlx::query(
        "SELECT value FROM settings WHERE key='telegram_bot_token' AND value NOT LIKE 'enc:v1:%'",
    )
    .fetch_optional(pool)
    .await?;
    if let Some(row) = plain_bot {
        let plain: String = row.try_get("value")?;
        let encrypted = encrypt(&plain)?;
        sqlx::query("UPDATE settings SET value=$1,updated_at=now() WHERE key='telegram_bot_token' AND value=$2")
            .bind(encrypted)
            .bind(plain)
            .execute(pool)
            .await?;
    }
    let enc_bot = sqlx::query(
        "SELECT value FROM settings WHERE key='telegram_bot_token' AND value LIKE 'enc:v1:%'",
    )
    .fetch_optional(pool)
    .await?;
    if let Some(row) = enc_bot {
        let encrypted: String = row.try_get("value")?;
        decrypt(&encrypted).context("failed to verify stored telegram_bot_token")?;
    }
    Ok(())
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let sum = digest::digest(&digest::SHA256, bytes);
    let mut out = String::with_capacity(sum.as_ref().len() * 2);
    for &b in sum.as_ref() {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

pub fn constant_time_eq(left: &str, right: &str) -> bool {
    let left_digest = digest::digest(&digest::SHA256, left.as_bytes());
    let right_digest = digest::digest(&digest::SHA256, right.as_bytes());
    let mut diff = 0u8;
    for (a, b) in left_digest
        .as_ref()
        .iter()
        .zip(right_digest.as_ref().iter())
    {
        diff |= a ^ b;
    }
    diff == 0 && left.len() == right.len()
}

/// Format an HTTP/HTTPS URL for user-facing labels without exposing userinfo, query tokens, or fragments.
pub fn sanitize_url_for_display(raw: &str) -> Option<String> {
    let mut parsed = reqwest::Url::parse(raw.trim()).ok()?;
    if !["http", "https"].contains(&parsed.scheme()) || parsed.host_str().is_none() {
        return None;
    }
    let _ = parsed.set_username("");
    let _ = parsed.set_password(None);
    parsed.set_query(None);
    parsed.set_fragment(None);
    Some(parsed.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypts_and_decrypts_provider_key() {
        std::env::set_var("SECRET_ENCRYPTION_KEY", "0123456789abcdef".repeat(4));
        let encrypted = encrypt("provider-secret").unwrap();
        assert!(encrypted.starts_with(PREFIX));
        assert!(!encrypted.contains("provider-secret"));
        assert_eq!(decrypt(&encrypted).unwrap(), "provider-secret");
        assert!(decrypt("enc:v1:invalid").is_err());
    }
}
