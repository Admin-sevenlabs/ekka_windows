frappe.pages["ekka-reports"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({
		parent: wrapper,
		title: __("Reports"),
		single_column: true,
	});
	wrapper.ekka_page = page;
	ekka_windows.render_reports(page);
};

frappe.pages["ekka-reports"].on_page_show = function (wrapper) {
	// the report to open comes from the address: /desk/ekka-reports/<report name>
	if (wrapper.ekka_page && wrapper.ekka_reports_ready) {
		ekka_windows.show_report_route(wrapper.ekka_page);
	}
	wrapper.ekka_reports_ready = true;
};
