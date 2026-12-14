app_name = "ekka_windows"
app_title = "Ekka Windows"
app_publisher = "Seven Labs"
app_description = "Ekka Windows CRM: theme, opportunity board and pipeline stage rules"
app_email = "admin@sevenlabs.in"
app_license = "mit"
required_apps = ["frappe/erpnext"]

# Desk assets (loaded on every desk page)
app_include_css = "/assets/ekka_windows/css/ekka_theme.css?v=14"
app_include_js = [
	"/assets/ekka_windows/js/ekka_board.js?v=14",
	"/assets/ekka_windows/js/ekka_analytics.js?v=14",
	"/assets/ekka_windows/js/ekka_opportunity.js?v=14",
	"/assets/ekka_windows/js/ekka_project.js?v=14",
	"/assets/ekka_windows/js/ekka_account.js?v=14",
]

# The pipeline definition is sent to the browser once, at login
boot_session = "ekka_windows.ekka_windows_core.pipeline.boot_session"

doc_events = {
	"Opportunity": {
		"validate": "ekka_windows.ekka_windows_core.pipeline.apply_stage_rules",
		"after_insert": "ekka_windows.ekka_windows_core.accounts.lead_files_to_opportunity",
		"on_update": "ekka_windows.ekka_windows_core.stage_history.record_stage",
		"on_trash": "ekka_windows.ekka_windows_core.stage_history.remove_history",
	},
	"Customer": {
		"validate": "ekka_windows.ekka_windows_core.accounts.sync_category",
	},
	"File": {
		"after_insert": "ekka_windows.ekka_windows_core.accounts.meeting_file_to_opportunity",
	},
	"Lead": {
		"before_insert": "ekka_windows.ekka_windows_core.stage_history.assign_client_id",
		"on_update": "ekka_windows.ekka_windows_core.accounts.lost_lead_prompt",
	},
}
