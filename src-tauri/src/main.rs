#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod acp;
mod agents;
mod api;
mod background;
mod bridge;
mod browser;
mod claim;
mod connectors;
mod core;
#[cfg(test)]
mod integration;
mod keys;
mod mcp;
mod oauth;
mod providers;
mod research_net;
mod rpc;
mod storage;
mod streams;
mod team;
mod updates;
use crate::core::{Host, Result};
use serde_json::{Value as V, json};
use tauri::{
    AppHandle, Manager, State, WebviewWindowBuilder,
    menu::{Menu, MenuItem, Submenu},
    webview::NewWindowResponse,
};
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
fn session(host: State<Host>) -> V {
    host.session()
}
#[tauri::command]
async fn api(host: State<'_, Host>, path: String, init: Option<V>) -> Result {
    host.api(&host.scope(), &path, &init.unwrap_or_default())
        .await
}
#[tauri::command]
async fn link(host: State<'_, Host>, action: String) -> Result {
    host.link(&action).await
}
#[tauri::command]
async fn preference(host: State<'_, Host>, name: String, value: bool) -> Result {
    host.preference(&name, value).await
}
#[tauri::command]
async fn keys(host: State<'_, Host>, request: keys::Request) -> Result {
    host.keys(request)
}
#[tauri::command]
async fn stream_open(host: State<'_, Host>, path: String) -> Result {
    Ok(host
        .stream(&path)
        .await
        .unwrap_or_else(|e| json!({"id":0,"error":e.error,"status":e.status})))
}
#[tauri::command]
fn stream_close(host: State<Host>, id: u64) {
    if let Some(token) = host.feeds.lock().remove(&id) {
        token.cancel();
    }
}
#[tauri::command]
async fn ai(host: State<'_, Host>, request: V) -> Result {
    host.ai(request).await
}
#[tauri::command]
async fn chat(host: State<'_, Host>, request: V) -> Result {
    host.chat(request).await
}
#[tauri::command]
async fn routines(host: State<'_, Host>) -> Result {
    host.routines(false).await
}
#[tauri::command]
async fn connectors(host: State<'_, Host>, request: V) -> Result {
    host.connector(&request).await
}
#[tauri::command]
async fn browser(host: State<'_, Host>, action: String, rect: Option<V>) -> Result {
    host.browser_action(&action, rect)
}
#[tauri::command]
async fn update(host: State<'_, Host>, action: String) -> Result {
    host.update(&action).await
}
#[tauri::command]
fn open_external(host: State<Host>, url: String) -> Result<()> {
    host.open(&url)
}

fn focus(app: &AppHandle, path: Option<&str>) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        if let Some(path) = path {
            app.state::<Host>().emit("navigate", json!([path]));
        }
    }
}
fn menus(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::default(app)?;
    let settings = MenuItem::with_id(app, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?;
    if let Some(tauri::menu::MenuItemKind::Submenu(first)) = menu.items()?.first() {
        first.insert(&settings, 1)?;
    }
    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &MenuItem::with_id(app, "larger", "Zoom In", true, Some("CmdOrCtrl+="))?,
            &MenuItem::with_id(app, "smaller", "Zoom Out", true, Some("CmdOrCtrl+-"))?,
            &MenuItem::with_id(app, "reset", "Actual Size", true, Some("CmdOrCtrl+0"))?,
            &MenuItem::with_id(app, "full", "Toggle Full Screen", true, Some("F11"))?,
        ],
    )?;
    menu.insert(&view, 2)?;
    Ok(menu)
}
fn local(u: &url::Url) -> bool {
    (cfg!(debug_assertions) && u.origin().ascii_serialization() == "http://127.0.0.1:1420")
        || (cfg!(windows)
            && u.host_str() == Some("tauri.localhost")
            && u.scheme() == "http"
            && u.port().is_none())
        || (!cfg!(windows)
            && u.scheme() == "tauri"
            && u.host_str() == Some("localhost")
            && u.port().is_none())
}
fn setup(app: &mut tauri::App) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let debug = cfg!(debug_assertions);
    let mock = debug && std::env::var("BROKERAGE_MOCK").as_deref() == Ok("1");
    let mut dir = app.path().app_data_dir()?;
    let mut service = app.config().identifier.clone();
    if debug {
        dir.push("debug");
        service.push_str(".debug");
    }
    let store = match storage::Storage::open(&dir, &service) {
        Ok(store) => store,
        Err(e) => {
            let handle = app.handle().clone();
            app.dialog()
                .message(e.error)
                .title("Chance")
                .show(move |_| handle.exit(1));
            return Ok(());
        }
    };
    let mock = mock || (debug && store.read(|d| d["mock"] == true));
    let host = Host::new(
        Some(app.handle().clone()),
        dir,
        store,
        api::server(mock),
        mock,
    )?;
    app.manage(host.clone());
    let nav = host.clone();
    let popup = host.clone();
    let win = WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
        .on_navigation(move |url| {
            if local(url) {
                return true;
            }
            if url.scheme() == "https" {
                let _ = nav.open(url.as_str());
            }
            false
        })
        .on_new_window(move |url, _| {
            if url.scheme() == "https" {
                let _ = popup.open(url.as_str());
            }
            NewWindowResponse::Deny
        })
        .on_page_load(|view, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                view.state::<Host>().close_feeds();
            }
        })
        .build()?;
    #[cfg(target_os = "macos")]
    {
        let handle = win.clone();
        win.on_window_event(move |event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = handle.hide();
            }
        });
    }
    win.show()?;
    win.set_focus()?;
    let zoom = std::sync::Mutex::new(1.0_f64);
    win.on_menu_event(move |win, event| match event.id().0.as_str() {
        "settings" => focus(win.app_handle(), Some("/settings")),
        "full" => {
            let _ = win.set_fullscreen(!win.is_fullscreen().unwrap_or_default());
        }
        action @ ("smaller" | "larger" | "reset") => {
            let mut z = zoom.lock().unwrap();
            *z = match action {
                "larger" => *z + 0.1,
                "smaller" => *z - 0.1,
                _ => 1.0,
            }
            .clamp(0.6, 2.0);
            if let Some(view) = win.get_webview_window("main") {
                let _ = view.set_zoom(*z);
            }
        }
        _ => {}
    });
    host.background();
    Ok(())
}
fn main() {
    #[cfg(not(debug_assertions))]
    if std::env::args_os()
        .skip(1)
        .any(|s| s.to_string_lossy().starts_with("--remote-debugging"))
    {
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            focus(app, None)
        }))
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .menu(menus)
        .invoke_handler(tauri::generate_handler![
            session,
            api,
            link,
            preference,
            keys,
            stream_open,
            stream_close,
            ai,
            chat,
            routines,
            connectors,
            browser,
            update,
            open_external
        ])
        .setup(setup)
        .build(tauri::generate_context!())
        .expect("Couldn't start Chance")
        .run(|app, event| match event {
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => focus(app, None),
            tauri::RunEvent::Exit => {
                if let Some(host) = app.try_state::<Host>() {
                    host.account.lock().rotate();
                    host.close_feeds();
                    host.browser.reset();
                    host.providers.cancel_all();
                    host.connections.stop();
                }
            }
            _ => {}
        })
}
