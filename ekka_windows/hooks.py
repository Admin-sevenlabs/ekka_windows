app_name = "ekka_windows"
app_title = "Ekka Windows"
app_publisher = "Seven Labs"
app_description = "Ekka Windows CRM: theme, opportunity board and pipeline stage rules"
app_email = "admin@sevenlabs.in"
app_license = "mit"
required_apps = ["frappe/erpnext"]

# Desk assets (loaded on every desk page)
app_include_css = "/assets/ekka_windows/css/ekka_theme.css?v=47"
app_include_js = [
	"/assets/ekka_windows/js/ekka_names.js?v=47",
	"/assets/ekka_windows/js/ekka_board.js?v=47",
	"/assets/ekka_windows/js/ekka_analytics.js?v=47",
	"/assets/ekka_windows/js/ekka_opportunity.js?v=47",
	"/assets/ekka_windows/js/ekka_project.js?v=47",
	"/assets/ekka_windows/js/ekka_account.js?v=47",
	"/assets/ekka_windows/js/ekka_lead.js?v=47",
	"/assets/ekka_windows/js/ekka_alerts.js?v=47",
	"/assets/ekka_windows/js/ekka_contact.js?v=47",
	"/assets/ekka_windows/js/ekka_assign.js?v=47",
	"/assets/ekka_windows/js/ekka_timeline.js?v=47",
	"/assets/ekka_windows/js/ekka_install.js?v=47",
	"/assets/ekka_windows/js/ekka_phone.js?v=47",
]

# The login page also offers the install
web_include_js = ["/assets/ekka_windows/js/ekka_install.js?v=47"]

# The pipeline definition is sent to the browser once, at login
boot_session = "ekka_windows.ekka_windows_core.pipeline.boot_session"
# ...and again on every page load, so a changed stage shows after a reload
extend_bootinfo = "ekka_windows.ekka_windows_core.pipeline.boot_session"

# The pipeline lives in the Sales Stage list; its fields are added on migrate
after_migrate = [
	"ekka_windows.ekka_windows_core.pipeline.setup_stages",
	"ekka_windows.ekka_windows_core.pipeline.setup_lost_fields",
	"ekka_windows.ekka_windows_core.accounts.setup_gst",
	"ekka_windows.ekka_windows_core.alerts.assignment_emails_off",
	"ekka_windows.ekka_windows_core.push.setup",
	"ekka_windows.ekka_windows_core.timeline.setup",
	"ekka_windows.ekka_windows_core.alerts.setup_check_in",
]

# Connections tab: only leads and opportunities
override_doctype_dashboards = {
	"Lead": "ekka_windows.ekka_windows_core.connections.lead",
	"Opportunity": "ekka_windows.ekka_windows_core.connections.opportunity",
	"Customer": "ekka_windows.ekka_windows_core.connections.customer",
}

doc_events = {
	"Opportunity": {
		"validate": [
			"ekka_windows.ekka_windows_core.leads.lock_owner",
			"ekka_windows.ekka_windows_core.leads.validate_opportunity_mobile",
			"ekka_windows.ekka_windows_core.pipeline.apply_stage_rules",
		],
		"before_insert": "ekka_windows.ekka_windows_core.leads.before_insert_opportunity",
		"after_insert": [
			"ekka_windows.ekka_windows_core.accounts.lead_files_to_opportunity",
			"ekka_windows.ekka_windows_core.leads.mark_lead_converted",
			"ekka_windows.ekka_windows_core.alerts.carry_assignees",
		],
		"on_update": [
			"ekka_windows.ekka_windows_core.stage_history.record_stage",
			"ekka_windows.ekka_windows_core.alerts.stage_alert",
		],
		"on_trash": "ekka_windows.ekka_windows_core.stage_history.remove_history",
	},
	"Sales Stage": {
		"validate": "ekka_windows.ekka_windows_core.pipeline.validate_stage",
		"on_update": "ekka_windows.ekka_windows_core.pipeline.clear_cache",
		"on_trash": "ekka_windows.ekka_windows_core.pipeline.clear_cache",
		"after_rename": "ekka_windows.ekka_windows_core.pipeline.stage_renamed",
	},
	"Contact": {
		"before_validate": "ekka_windows.ekka_windows_core.contacts.single_fields",
		"validate": [
			"ekka_windows.ekka_windows_core.leads.validate_contact_mobile",
			"ekka_windows.ekka_windows_core.contacts.sync_parties",
		],
	},
	"Customer": {
		"validate": "ekka_windows.ekka_windows_core.accounts.sync_category",
	},
	"File": {
		"after_insert": "ekka_windows.ekka_windows_core.accounts.meeting_file_to_opportunity",
	},
	"Event": {
		"on_update": "ekka_windows.ekka_windows_core.alerts.meeting_alert",
	},
	"Notification Settings": {
		"before_insert": "ekka_windows.ekka_windows_core.alerts.no_assignment_email",
		"validate": "ekka_windows.ekka_windows_core.alerts.no_assignment_email",
	},
	"Notification Log": {
		"after_insert": "ekka_windows.ekka_windows_core.push.notify",
	},
	"Lead": {
		"before_insert": "ekka_windows.ekka_windows_core.leads.before_insert_lead",
		"validate": "ekka_windows.ekka_windows_core.leads.validate_lead",
		"on_update": "ekka_windows.ekka_windows_core.accounts.lost_lead_prompt",
	},
}

# Meeting reminders that have fallen due
scheduler_events = {
	"cron": {
		"* * * * *": ["ekka_windows.ekka_windows_core.alerts.send_meeting_reminders"],
	},
}
