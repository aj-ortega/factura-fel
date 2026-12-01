use crate::models::{CatalogItem, InvoicePayload, InvoiceRecord, Recipient};
use rusqlite::{Connection, params};
use std::path::Path;

pub fn initialize(path: &Path) -> Result<(), String> {
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         CREATE TABLE IF NOT EXISTS settings (
           key TEXT PRIMARY KEY,
           value TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS invoices (
           id TEXT PRIMARY KEY,
           status TEXT NOT NULL,
           payload TEXT NOT NULL,
           created_at TEXT NOT NULL,
           updated_at TEXT NOT NULL,
           expires_at TEXT NOT NULL,
           authorization TEXT,
           serie TEXT,
           numero TEXT,
           certified_at TEXT,
           last_error TEXT
         );
         CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status);
         CREATE INDEX IF NOT EXISTS idx_invoices_updated ON invoices(updated_at DESC);
         CREATE TABLE IF NOT EXISTS catalog_items (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           descripcion TEXT NOT NULL COLLATE NOCASE UNIQUE,
           precio REAL NOT NULL CHECK(precio >= 0),
           updated_at TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS recipients (
           nit TEXT PRIMARY KEY COLLATE NOCASE,
           nombre TEXT NOT NULL,
           direccion TEXT NOT NULL,
           correo TEXT NOT NULL DEFAULT '',
           municipio TEXT NOT NULL DEFAULT 'GUATEMALA',
           updated_at TEXT NOT NULL
         );
         CREATE INDEX IF NOT EXISTS idx_catalog_description
           ON catalog_items(descripcion COLLATE NOCASE);
         CREATE INDEX IF NOT EXISTS idx_recipients_name
           ON recipients(nombre COLLATE NOCASE);
         UPDATE invoices SET status='uncertain',
           last_error='La aplicación se cerró durante la emisión. Verifica el documento en FelCore/SAT antes de reintentar.'
         WHERE status='sending';",
    )
    .map_err(|e| e.to_string())
}

pub fn set_setting(path: &Path, key: &str, value: &str) -> Result<(), String> {
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO settings(key,value) VALUES(?1,?2)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![key, value],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn get_setting(path: &Path, key: &str) -> Result<Option<String>, String> {
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare("SELECT value FROM settings WHERE key=?1")
        .map_err(|e| e.to_string())?;
    let mut rows = stmt.query(params![key]).map_err(|e| e.to_string())?;
    Ok(rows
        .next()
        .map_err(|e| e.to_string())?
        .map(|row| row.get(0))
        .transpose()
        .map_err(|e| e.to_string())?)
}

pub fn archive_expired(path: &Path) -> Result<(), String> {
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE invoices SET status='archived', updated_at=datetime('now')
         WHERE status='draft' AND julianday(expires_at) <= julianday('now')",
        [],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn list(path: &Path) -> Result<Vec<InvoiceRecord>, String> {
    archive_expired(path)?;
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id,status,payload,created_at,updated_at,expires_at,
                    authorization,serie,numero,certified_at,last_error
             FROM invoices ORDER BY updated_at DESC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            let raw: String = r.get(2)?;
            let payload = serde_json::from_str::<InvoicePayload>(&raw).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(
                    raw.len(),
                    rusqlite::types::Type::Text,
                    Box::new(e),
                )
            })?;
            Ok(InvoiceRecord {
                id: r.get(0)?,
                status: r.get(1)?,
                payload,
                created_at: r.get(3)?,
                updated_at: r.get(4)?,
                expires_at: r.get(5)?,
                authorization: r.get(6)?,
                serie: r.get(7)?,
                numero: r.get(8)?,
                certified_at: r.get(9)?,
                last_error: r.get(10)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

pub fn get(path: &Path, id: &str) -> Result<InvoiceRecord, String> {
    list(path)?
        .into_iter()
        .find(|record| record.id == id)
        .ok_or_else(|| "No se encontró la factura.".into())
}

pub fn list_catalog_items(path: &Path) -> Result<Vec<CatalogItem>, String> {
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id,descripcion,precio,updated_at
             FROM catalog_items ORDER BY descripcion COLLATE NOCASE",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(CatalogItem {
                id: row.get(0)?,
                descripcion: row.get(1)?,
                precio: row.get(2)?,
                updated_at: row.get(3)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

pub fn list_recipients(path: &Path) -> Result<Vec<Recipient>, String> {
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT nit,nombre,direccion,correo,municipio
             FROM recipients ORDER BY nombre COLLATE NOCASE",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(Recipient {
                nit: row.get(0)?,
                nombre: row.get(1)?,
                direccion: row.get(2)?,
                correo: row.get(3)?,
                municipio: row.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

pub fn upsert_recipient(path: &Path, payload: &InvoicePayload, now: &str) -> Result<(), String> {
    if payload.nit_receptor.trim().is_empty()
        || payload.nit_receptor.eq_ignore_ascii_case("CF")
        || payload.nombre_receptor.trim().is_empty()
    {
        return Ok(());
    }
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO recipients(nit,nombre,direccion,correo,municipio,updated_at)
         VALUES(?1,?2,?3,?4,?5,?6)
         ON CONFLICT(nit) DO UPDATE SET nombre=excluded.nombre,
           direccion=excluded.direccion,correo=excluded.correo,
           municipio=excluded.municipio,updated_at=excluded.updated_at",
        params![
            payload.nit_receptor.trim(),
            payload.nombre_receptor.trim(),
            payload.direccion_receptor.trim(),
            payload.correo_receptor.trim(),
            payload.municipio_receptor.trim(),
            now
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}
