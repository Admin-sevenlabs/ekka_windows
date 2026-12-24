// Ekka Windows: lets the browser offer "Install app" on a phone, a tablet or a computer
(function () {
	var head = document.head;
	if (!head || head.querySelector('link[rel="manifest"]')) return;
	var add = function (tag, attrs) {
		var el = document.createElement(tag);
		Object.keys(attrs).forEach(function (key) { el.setAttribute(key, attrs[key]); });
		head.appendChild(el);
	};
	add("link", { rel: "manifest", href: "/assets/ekka_windows/manifest.json?v=1" });
	add("link", { rel: "apple-touch-icon", href: "/assets/ekka_windows/images/ekka-icon-192.png" });
	if (!head.querySelector('meta[name="theme-color"]')) add("meta", { name: "theme-color", content: "#1b2a5c" });
	add("meta", { name: "mobile-web-app-capable", content: "yes" });
	add("meta", { name: "apple-mobile-web-app-title", content: "Ekka" });
})();
