frappe.pages["ekka-analytics"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({
		parent: wrapper,
		title: __("Analytics"),
		single_column: true,
	});
	wrapper.ekka_page = page;
	ekka_windows.render_analytics(page);
};
