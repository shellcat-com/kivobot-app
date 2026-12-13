// The starting page. The app pushes its state with window.kivobotStartup(status) and the page
// asks for it once on load, in case the push came first.
(() => {
  const tauri = window.__TAURI_INTERNALS__;
  const main = document.querySelector(".startup");
  const title = document.getElementById("title");
  const detail = document.getElementById("detail");
  const retry = document.getElementById("retry");

  window.kivobotStartup = (status) => {
    if (!status || typeof status !== "object") return;
    if (status.state === "error") {
      main.classList.add("error");
      main.classList.toggle("log", status.log === true);
      title.textContent = status.title || "KivoBot did not start";
      detail.textContent = status.detail || "";
      retry.hidden = !status.retry;
      if (status.retry) retry.focus();
    } else {
      main.classList.remove("error", "log");
      title.textContent = "Starting KivoBot";
      detail.textContent = "This takes a few seconds.";
      retry.hidden = true;
    }
  };

  retry.addEventListener("click", () => {
    window.kivobotStartup({ state: "starting" });
    tauri?.invoke("desktop_retry").catch(() => undefined);
  });

  tauri
    ?.invoke("desktop_status")
    .then((text) => {
      if (text) window.kivobotStartup(JSON.parse(text));
    })
    .catch(() => undefined);
})();
