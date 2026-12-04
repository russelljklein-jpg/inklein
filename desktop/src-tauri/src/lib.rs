//! Inklein for Mac and Windows: the live site in its own window, so the app is always the current version.
//!
//! Google won't sign anyone in inside an app's own window, so sign-in and connecting Google open in the
//! student's browser, which hands back with an inklein:// link (the deep-link plugin; see web/src/lib/desktop.ts).
//! Any page outside Inklein opens in the browser too.

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

const APP: &str = "https://russelljklein-jpg.github.io/inklein/";

pub fn run() {
    let mut builder = tauri::Builder::default();

    // One Inklein at a time: opening it again (or an inklein:// link) brings the open window forward.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }));
    }

    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // Windows and Linux learn about inklein:// links at run time; macOS reads them from the app bundle.
            #[cfg(any(windows, target_os = "linux"))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let _ = app.deep_link().register_all();
            }
            let handle = app.handle().clone();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(APP.parse().expect("app address")))
                .title("Inklein")
                .inner_size(1200.0, 820.0)
                .min_inner_size(380.0, 560.0)
                .on_navigation(move |url| {
                    let web = url.scheme() == "https" || url.scheme() == "http";
                    if web && !url.as_str().starts_with(APP) {
                        let _ = handle.opener().open_url(url.as_str(), None::<&str>);
                        return false;
                    }
                    true
                })
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Inklein");
}
