function elysiumAddress(address) {
  return `https://elysium.kinetiq.xyz/address/${address}`;
}

function gmgnAddress(address) {
  return `https://gmgn.ai/elysium/address/${address}`;
}

function gmgnToken(address) {
  return `https://gmgn.ai/elysium/token/${address}`;
}

function link(href, text) {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.target = "_blank";
  anchor.rel = "noopener";
  anchor.textContent = text;
  return anchor;
}

function walletItem(address) {
  const item = document.createElement("li");
  const text = document.createElement("span");
  text.textContent = address;
  item.append(text, link(elysiumAddress(address), "Elysium"), link(gmgnAddress(address), "GMGN"));
  return item;
}

function ticker(coin) {
  return coin.symbol ? `$${coin.symbol}` : `${coin.address.slice(0, 6)}…${coin.address.slice(-4)}`;
}

export function renderBundlePanel(bundles) {
  const card = document.createElement("section");
  card.className = "scan-card bundle-card";
  const title = document.createElement("div");
  title.className = "scan-title";
  title.textContent = "Bundles from normies";
  card.appendChild(title);
  if (!bundles.length) {
    const empty = document.createElement("div");
    empty.className = "scan-line";
    empty.textContent = "No bundles";
    card.appendChild(empty);
    return card;
  }
  bundles.forEach((bundle, index) => {
    const line = document.createElement("div");
    line.className = "bundle-line";
    const label = document.createElement("span");
    label.textContent = `Bundle ${index + 1}:`;
    line.appendChild(label);
    for (const coin of bundle.coins.slice(0, 3)) {
      line.appendChild(link(gmgnToken(coin.address), ticker(coin)));
    }
    const dots = document.createElement("button");
    dots.type = "button";
    dots.className = "count-num";
    dots.textContent = "···";
    dots.setAttribute("aria-expanded", "false");
    const list = document.createElement("ul");
    list.className = "bucket-list";
    list.hidden = true;
    list.replaceChildren(...bundle.wallets.map(walletItem));
    dots.addEventListener("click", () => {
      const open = list.hidden;
      list.hidden = !open;
      dots.setAttribute("aria-expanded", open ? "true" : "false");
    });
    line.appendChild(dots);
    card.append(line, list);
  });
  return card;
}
