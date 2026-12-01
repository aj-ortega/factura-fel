use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InvoiceItem {
    pub cantidad: f64,
    pub descripcion: String,
    pub precio: f64,
    pub tipo: String,
    #[serde(default)]
    pub descuento: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InvoicePayload {
    pub nit_receptor: String,
    #[serde(default)]
    pub nombre_receptor: String,
    pub direccion_receptor: String,
    #[serde(default)]
    pub correo_receptor: String,
    #[serde(default = "default_city")]
    pub municipio_receptor: String,
    #[serde(default = "default_city")]
    pub departamento_receptor: String,
    pub items: Vec<InvoiceItem>,
}

fn default_city() -> String {
    "GUATEMALA".into()
}

#[derive(Debug, Serialize, Deserialize)]
pub struct DraftInput {
    pub id: Option<String>,
    pub payload: InvoicePayload,
}

#[derive(Debug, Serialize)]
pub struct InvoiceRecord {
    pub id: String,
    pub status: String,
    pub payload: InvoicePayload,
    pub created_at: String,
    pub updated_at: String,
    pub expires_at: String,
    pub authorization: Option<String>,
    pub serie: Option<String>,
    pub numero: Option<String>,
    pub certified_at: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct SettingsInput {
    pub nit_emisor: String,
    pub establecimiento: i64,
    pub bearer_token: Option<String>,
    pub token_fel: Option<String>,
    pub sandbox: bool,
}

#[derive(Debug, Serialize)]
pub struct PublicSettings {
    pub nit_emisor: String,
    pub establecimiento: i64,
    pub sandbox: bool,
    pub credentials_configured: bool,
}

#[derive(Debug, Deserialize)]
pub struct CancelInput {
    pub id: String,
    pub observacion: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct CatalogItem {
    pub id: i64,
    pub descripcion: String,
    pub precio: f64,
    pub updated_at: String,
}

#[derive(Debug, Deserialize)]
pub struct CatalogItemInput {
    pub id: Option<i64>,
    pub descripcion: String,
    pub precio: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct Recipient {
    pub nit: String,
    pub nombre: String,
    pub direccion: String,
    pub correo: String,
    pub municipio: String,
}
