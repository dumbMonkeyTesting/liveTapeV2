const KEY = "alchemyApiKey";

export function readAlchemyKey() {
  return localStorage.getItem(KEY) || "";
}

export function bindAlchemyKey(input) {
  if (!input) return;
  input.value = readAlchemyKey();
  input.addEventListener("input", () => {
    localStorage.setItem(KEY, input.value.trim());
  });
}

export function mountSidebar(active) {
  const nav = document.createElement("nav");
  nav.className = "sidebar";
  nav.innerHTML = `
    <a href="/" data-page="tape">Txn filter</a>
    <a href="/sus-behaviour" data-page="sus">Sus behaviour live</a>
    <a href="/scan-ca" data-page="scan">Scan CA</a>`;
  const link = nav.querySelector(`[data-page="${active}"]`);
  if (link) link.classList.add("active");
  document.body.prepend(nav);
}

export async function copyWallet(address) {
  try {
    await navigator.clipboard.writeText(address);
  } catch {
    const area = document.createElement("textarea");
    area.value = address;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
}
