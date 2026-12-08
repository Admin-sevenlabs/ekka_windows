frappe.pages["opportunity-board"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({
		parent: wrapper,
		title: __("Opportunities"),
		single_column: true,
	});
	wrapper.ekka_page = page;
	page.set_primary_action(__("Add Opportunity"), function () {
		frappe.new_doc("Opportunity");
	});
	ekka_windows.render_board(page);
};

frappe.pages["opportunity-board"].on_page_show = function (wrapper) {
	// reload when coming back from a record, so moved or edited cards are current
	if (wrapper.ekka_page && wrapper.ekka_loaded_once) {
		ekka_windows.render_board(wrapper.ekka_page);
	}
	wrapper.ekka_loaded_once = true;
};
