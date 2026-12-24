// Ekka Windows: the records carry the names the team knows them by
// (an Account, a Fabricator, a Meeting, a Task, a Call), on every list, form, button and menu
(function () {
	var NAMES = {
		"Customer": "Account",
		"Customers": "Accounts",
		"Supplier": "Fabricator",
		"Suppliers": "Fabricators",
		"Event": "Meeting",
		"Events": "Meetings",
		"Glass Order": "Task",
		"Glass Orders": "Tasks",
		"Sales Call": "Call",
		"Sales Calls": "Calls",
		"Customer Name": "Account Name",
		"Customer Group": "Category",
		"Supplier Name": "Fabricator Name"
	};
	var apply = function () {
		if (!window.frappe) return;
		frappe._messages = frappe._messages || {};
		Object.keys(NAMES).forEach(function (key) { frappe._messages[key] = NAMES[key]; });
	};
	apply();
	if (window.jQuery) {
		jQuery(document).on("startup app_ready", apply);
		jQuery(apply);
	}
})();
