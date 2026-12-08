app_name = "ekka_windows"
app_title = "Ekka Windows"
app_publisher = "Seven Labs"
app_description = "Ekka Windows CRM: theme, opportunity board and pipeline stage rules"
app_email = "admin@sevenlabs.in"
app_license = "mit"
required_apps = ["frappe/erpnext"]

# Desk assets (loaded on every desk page)
app_include_css = "/assets/ekka_windows/css/ekka_theme.css?v=6"
app_include_js = [
	"/assets/ekka_windows/js/ekka_board.js?v=6",
	"/assets/ekka_windows/js/ekka_analytics.js?v=6",
]

# The pipeline definition is sent to the browser once, at login
boot_session = "ekka_windows.ekka_windows_core.pipeline.boot_session"

doc_events = {
	"Opportunity": {
		"validate": "ekka_windows.ekka_windows_core.pipeline.apply_stage_rules",
	},
}
