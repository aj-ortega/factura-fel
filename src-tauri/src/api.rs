use reqwest::{Client, StatusCode};
use serde_json::{Value, json};

const BASE_URL: &str = "https://apifelcore.com/api";

async fn post(bearer: &str, route: &str, body: Value) -> Result<Value, String> {
    let response = Client::new()
        .post(format!("{BASE_URL}{route}"))
        .bearer_auth(bearer)
        .header("Accept", "application/json")
        .json(&body)
        .timeout(std::time::Duration::from_secs(70))
        .send()
        .await
        .map_err(|e| format!("No se pudo conectar con FelCore: {e}"))?;
    let status = response.status();
    let value: Value = response
        .json()
        .await
        .map_err(|e| format!("FelCore devolvió una respuesta inválida: {e}"))?;
    if status.is_success() && value["success"].as_bool().unwrap_or(false) {
        Ok(value)
    } else {
        let message = value["message"]
            .as_str()
            .or_else(|| value["error"]["message"].as_str())
            .unwrap_or("FelCore rechazó la operación");
        let uncertain = status == StatusCode::GATEWAY_TIMEOUT
            || value["error"]["resultado_indeterminado"]
                .as_bool()
                .unwrap_or(false);
        if uncertain {
            Err(format!("RESULTADO_INDETERMINADO: {message}"))
        } else {
            Err(format!("{message} (HTTP {})", status.as_u16()))
        }
    }
}

pub async fn emit(
    bearer: &str,
    token_fel: &str,
    nit: &str,
    establecimiento: i64,
    payload: &crate::models::InvoicePayload,
) -> Result<Value, String> {
    let mut body = serde_json::to_value(payload).map_err(|e| e.to_string())?;
    let object = body.as_object_mut().ok_or("Datos de factura inválidos")?;
    if let Some(items) = object.get_mut("items").and_then(Value::as_array_mut) {
        for item in items {
            if let Some(item) = item.as_object_mut() {
                // Estos campos son metadatos locales de FacturaFEL y no
                // forman parte del contrato fiscal de API FelCore.
                item.remove("origen");
                item.remove("fecha_agregado");
                item.insert("descuento".into(), json!(0));
            }
        }
    }
    object.insert("nit".into(), json!(nit));
    object.insert("token_fel".into(), json!(token_fel));
    object.insert("establecimiento".into(), json!(establecimiento));
    object.insert("descargar_pdf".into(), json!(false));
    post(bearer, "/fel/emitir-factura", body).await
}

pub async fn receiver_name(
    bearer: &str,
    token_fel: &str,
    nit: &str,
    receptor: &str,
) -> Result<Value, String> {
    post(
        bearer,
        "/fel/nombre-receptor",
        json!({"nit":nit,"token_fel":token_fel,"nit_receptor":receptor}),
    )
    .await
}

pub async fn pdf(
    bearer: &str,
    token_fel: &str,
    nit: &str,
    receptor: &str,
    authorization: &str,
) -> Result<Value, String> {
    post(
        bearer,
        "/fel/descargar-pdf",
        json!({"nit":nit,"token_fel":token_fel,"nit_receptor":receptor,
               "numero_autorizacion":authorization}),
    )
    .await
}

pub async fn cancel(
    bearer: &str,
    token_fel: &str,
    nit: &str,
    receptor: &str,
    authorization: &str,
    observation: &str,
) -> Result<Value, String> {
    post(
        bearer,
        "/fel/anular-documento",
        json!({"nit":nit,"token_fel":token_fel,"nit_receptor":receptor,
               "numero_autorizacion":authorization,"observacion":observation,
               "descargar_pdf":false}),
    )
    .await
}
