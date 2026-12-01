mod api;
mod db;
mod models;

use base64::Engine;
use chrono::{Duration, Utc};
use keyring::Entry;
use models::{CancelInput, CatalogItemInput, DraftInput, PublicSettings, SettingsInput};
use rusqlite::{Connection, params};
use std::path::PathBuf;
use tauri::{Manager, State};
use tokio::sync::Mutex;

struct AppState {
    db_path: PathBuf,
    operation_lock: Mutex<()>,
}

const KEYRING_SERVICE: &str = "gt.facturafel.desktop";

fn secret(name: &str) -> Result<String, String> {
    Entry::new(KEYRING_SERVICE, name)
        .map_err(|e| format!("No se pudo abrir el almacén seguro: {e}"))?
        .get_password()
        .map_err(|_| "Faltan credenciales. Configúralas antes de continuar.".into())
}

fn set_secret(name: &str, value: &str) -> Result<(), String> {
    Entry::new(KEYRING_SERVICE, name)
        .map_err(|e| format!("No se pudo abrir el almacén seguro: {e}"))?
        .set_password(value)
        .map_err(|e| format!("No se pudo guardar la credencial: {e}"))
}

fn api_context(state: &AppState) -> Result<(String, String, String, i64), String> {
    let bearer = secret("bearer_token")?;
    let token_fel = secret("token_fel")?;
    let nit = db::get_setting(&state.db_path, "nit_emisor")?
        .filter(|s| !s.is_empty())
        .ok_or("Configura el NIT emisor.")?;
    let establishment = db::get_setting(&state.db_path, "establecimiento")?
        .unwrap_or_else(|| "1".into())
        .parse()
        .map_err(|_| "El establecimiento configurado no es válido.")?;
    Ok((bearer, token_fel, nit, establishment))
}

#[tauri::command]
fn get_settings(state: State<AppState>) -> Result<PublicSettings, String> {
    let nit_emisor = db::get_setting(&state.db_path, "nit_emisor")?.unwrap_or_default();
    let establecimiento = db::get_setting(&state.db_path, "establecimiento")?
        .unwrap_or_else(|| "1".into())
        .parse()
        .unwrap_or(1);
    let sandbox = db::get_setting(&state.db_path, "sandbox")?.as_deref() == Some("true");
    let credentials_configured = secret("bearer_token").is_ok() && secret("token_fel").is_ok();
    Ok(PublicSettings {
        nit_emisor,
        establecimiento,
        sandbox,
        credentials_configured,
    })
}

#[tauri::command]
fn save_settings(input: SettingsInput, state: State<AppState>) -> Result<(), String> {
    if input.nit_emisor.trim().is_empty() || input.establecimiento < 1 {
        return Err("Ingresa un NIT y establecimiento válidos.".into());
    }
    db::set_setting(&state.db_path, "nit_emisor", input.nit_emisor.trim())?;
    db::set_setting(
        &state.db_path,
        "establecimiento",
        &input.establecimiento.to_string(),
    )?;
    db::set_setting(
        &state.db_path,
        "sandbox",
        if input.sandbox { "true" } else { "false" },
    )?;
    if let Some(value) = input.bearer_token.filter(|v| !v.trim().is_empty()) {
        set_secret("bearer_token", value.trim())?;
    }
    if let Some(value) = input.token_fel.filter(|v| !v.trim().is_empty()) {
        set_secret("token_fel", value.trim())?;
    }
    Ok(())
}

#[tauri::command]
fn list_invoices(state: State<AppState>) -> Result<Vec<models::InvoiceRecord>, String> {
    db::list(&state.db_path)
}

#[tauri::command]
fn save_draft(input: DraftInput, state: State<AppState>) -> Result<String, String> {
    if input.payload.items.is_empty() {
        return Err("Agrega al menos un producto o servicio.".into());
    }
    let id = input.id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let now = Utc::now();
    let payload = serde_json::to_string(&input.payload).map_err(|e| e.to_string())?;
    let conn = Connection::open(&state.db_path).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO invoices(id,status,payload,created_at,updated_at,expires_at)
         VALUES(?1,'draft',?2,?3,?3,?4)
         ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,status='draft',
           updated_at=excluded.updated_at,expires_at=excluded.expires_at,last_error=NULL
         WHERE invoices.status IN ('draft','archived')",
        params![
            id,
            payload,
            now.to_rfc3339(),
            (now + Duration::days(30)).to_rfc3339()
        ],
    )
    .map_err(|e| e.to_string())?;
    db::upsert_recipient(&state.db_path, &input.payload, &now.to_rfc3339())?;
    Ok(id)
}

#[tauri::command]
fn list_catalog_items(state: State<AppState>) -> Result<Vec<models::CatalogItem>, String> {
    db::list_catalog_items(&state.db_path)
}

#[tauri::command]
fn save_catalog_item(input: CatalogItemInput, state: State<AppState>) -> Result<i64, String> {
    let description = input.descripcion.trim();
    if description.is_empty() {
        return Err("Escribe una descripción.".into());
    }
    if !input.precio.is_finite() || input.precio < 0.0 {
        return Err("El precio debe ser igual o mayor que cero.".into());
    }
    let conn = Connection::open(&state.db_path).map_err(|e| e.to_string())?;
    let now = Utc::now().to_rfc3339();
    if let Some(id) = input.id {
        conn.execute(
            "UPDATE catalog_items SET descripcion=?2,precio=?3,updated_at=?4 WHERE id=?1",
            params![id, description, input.precio, now],
        )
        .map_err(|error| {
            if error.to_string().contains("UNIQUE") {
                "Ya existe un objeto con esa descripción.".into()
            } else {
                error.to_string()
            }
        })?;
        Ok(id)
    } else {
        conn.execute(
            "INSERT INTO catalog_items(descripcion,precio,updated_at) VALUES(?1,?2,?3)",
            params![description, input.precio, now],
        )
        .map_err(|error| {
            if error.to_string().contains("UNIQUE") {
                "Ya existe un objeto con esa descripción.".into()
            } else {
                error.to_string()
            }
        })?;
        Ok(conn.last_insert_rowid())
    }
}

#[tauri::command]
fn delete_catalog_item(id: i64, state: State<AppState>) -> Result<(), String> {
    let conn = Connection::open(&state.db_path).map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM catalog_items WHERE id=?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn list_recipients(state: State<AppState>) -> Result<Vec<models::Recipient>, String> {
    db::list_recipients(&state.db_path)
}

#[tauri::command]
fn delete_draft(id: String, state: State<AppState>) -> Result<(), String> {
    let conn = Connection::open(&state.db_path).map_err(|e| e.to_string())?;
    conn.execute(
        "DELETE FROM invoices WHERE id=?1 AND status IN ('draft','archived')",
        params![id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn lookup_receiver(
    nit_receptor: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    if nit_receptor.trim().eq_ignore_ascii_case("CF") {
        return Ok("CONSUMIDOR FINAL".into());
    }
    let (bearer, token_fel, nit, _) = api_context(&state)?;
    let result = api::receiver_name(&bearer, &token_fel, &nit, nit_receptor.trim()).await?;
    result["data"]["nombre"]
        .as_str()
        .map(str::to_string)
        .ok_or_else(|| "FelCore no devolvió el nombre del receptor.".into())
}

#[tauri::command]
async fn issue_invoice(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let _guard = state
        .operation_lock
        .try_lock()
        .map_err(|_| "Ya hay una operación FEL en curso.")?;
    let record = db::get(&state.db_path, &id)?;
    if !matches!(record.status.as_str(), "draft" | "archived") {
        return Err("Esta factura ya no se puede emitir desde borradores.".into());
    }
    let (bearer, token_fel, nit, establishment) = api_context(&state)?;
    let conn = Connection::open(&state.db_path).map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE invoices SET status='sending',updated_at=?2,last_error=NULL WHERE id=?1",
        params![id, Utc::now().to_rfc3339()],
    )
    .map_err(|e| e.to_string())?;
    drop(conn);

    match api::emit(&bearer, &token_fel, &nit, establishment, &record.payload).await {
        Ok(response) => {
            let data = &response["data"];
            let conn = Connection::open(&state.db_path).map_err(|e| e.to_string())?;
            conn.execute(
                "UPDATE invoices SET status='issued',updated_at=?2,authorization=?3,
                 serie=?4,numero=?5,certified_at=?6,last_error=NULL WHERE id=?1",
                params![
                    id,
                    Utc::now().to_rfc3339(),
                    data["numero_autorizacion"].as_str(),
                    data["serie"].as_str(),
                    data["numero"].as_str(),
                    data["fecha_certificacion"].as_str()
                ],
            )
            .map_err(|e| e.to_string())?;
            Ok(())
        }
        Err(error) => {
            let status = if error.starts_with("RESULTADO_INDETERMINADO") {
                "uncertain"
            } else {
                "draft"
            };
            let conn = Connection::open(&state.db_path).map_err(|e| e.to_string())?;
            conn.execute(
                "UPDATE invoices SET status=?2,updated_at=?3,last_error=?4 WHERE id=?1",
                params![id, status, Utc::now().to_rfc3339(), error],
            )
            .map_err(|e| e.to_string())?;
            Err(error)
        }
    }
}

#[tauri::command]
async fn save_pdf(id: String, path: String, state: State<'_, AppState>) -> Result<(), String> {
    let record = db::get(&state.db_path, &id)?;
    let authorization = record
        .authorization
        .as_deref()
        .ok_or("La factura no tiene número de autorización.")?;
    let (bearer, token_fel, nit, _) = api_context(&state)?;
    let response = api::pdf(
        &bearer,
        &token_fel,
        &nit,
        &record.payload.nit_receptor,
        authorization,
    )
    .await?;
    let encoded = response["data"]["base64"]
        .as_str()
        .ok_or("FelCore no devolvió el PDF.")?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|_| "El PDF recibido no es válido.")?;
    std::fs::write(path, bytes).map_err(|e| format!("No se pudo guardar el PDF: {e}"))
}

#[tauri::command]
async fn cancel_invoice(input: CancelInput, state: State<'_, AppState>) -> Result<(), String> {
    let _guard = state
        .operation_lock
        .try_lock()
        .map_err(|_| "Ya hay una operación FEL en curso.")?;
    let record = db::get(&state.db_path, &input.id)?;
    if record.status != "issued" {
        return Err("Solo se pueden anular documentos emitidos y vigentes.".into());
    }
    let authorization = record
        .authorization
        .as_deref()
        .ok_or("Falta autorización.")?;
    let (bearer, token_fel, nit, _) = api_context(&state)?;
    let response = api::cancel(
        &bearer,
        &token_fel,
        &nit,
        &record.payload.nit_receptor,
        authorization,
        &input.observacion,
    )
    .await?;
    let api_status = response["data"]["estado"].as_str().unwrap_or("");
    let status = if matches!(api_status, "ANULADO" | "I") {
        "cancelled"
    } else {
        return Err(response["message"]
            .as_str()
            .unwrap_or("SAT no confirmó la anulación.")
            .into());
    };
    let conn = Connection::open(&state.db_path).map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE invoices SET status=?2,updated_at=?3 WHERE id=?1",
        params![input.id, status, Utc::now().to_rfc3339()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let db_path = data_dir.join("facturafel.sqlite3");
            db::initialize(&db_path).map_err(std::io::Error::other)?;
            app.manage(AppState {
                db_path,
                operation_lock: Mutex::new(()),
            });
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            list_invoices,
            list_catalog_items,
            save_catalog_item,
            delete_catalog_item,
            list_recipients,
            save_draft,
            delete_draft,
            lookup_receiver,
            issue_invoice,
            save_pdf,
            cancel_invoice
        ])
        .run(tauri::generate_context!())
        .expect("error while building FacturaFEL");
}
