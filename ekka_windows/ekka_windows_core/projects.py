"""Projects: created from a template, linked to the opportunity, tasks shown by task list."""

import html
import re

import frappe
from frappe import _
from frappe.utils import cint, nowdate

KEY_PREFIX = "AK-"
# built-in project groups that are not in use
UNUSED_GROUPS = ("Internal", "External", "Other")
CLOSED_STATUS = {"Completed": "Completed", "cancelled Ekka": "Cancelled"}


def _has(doctype, fieldname):
	return frappe.get_meta(doctype).has_field(fieldname)


def _next_key():
	highest = 0
	for (key,) in frappe.db.sql(
		"SELECT `custom_zoho_key` FROM `tabProject` WHERE `custom_zoho_key` LIKE %s", (KEY_PREFIX + "%",)
	):
		tail = (key or "")[len(KEY_PREFIX):]
		if tail.isdigit():
			highest = max(highest, int(tail))
	return KEY_PREFIX + str(highest + 1)


def _project_row(row):
	return {
		"name": row.name,
		"key": row.get("custom_zoho_key"),
		"project_name": row.project_name,
		"percent": row.percent_complete or 0,
		"owner": row.get("custom_project_owner"),
		"status": row.get("custom_project_status") or row.status,
		"start": str(row.expected_start_date) if row.expected_start_date else None,
		"end": str(row.expected_end_date) if row.expected_end_date else None,
	}


PROJECT_FIELDS = [
	"name",
	"project_name",
	"percent_complete",
	"status",
	"expected_start_date",
	"expected_end_date",
	"custom_zoho_key",
	"custom_project_owner",
	"custom_project_status",
]


@frappe.whitelist()
def get_setup():
	"""Choices of the New Project form."""
	status_field = frappe.get_meta("Project").get_field("custom_project_status")
	statuses = [o for o in ((status_field.options if status_field else "") or "").split("\n") if o]
	template_fields = ["name"]
	if _has("Project Template", "custom_project_status"):
		template_fields.append("custom_project_status")
	templates = frappe.get_all("Project Template", fields=template_fields, order_by="creation asc", limit_page_length=0)
	groups = [
		g
		for g in frappe.get_all("Project Type", pluck="name", order_by="name asc", limit_page_length=0)
		if g not in UNUSED_GROUPS
	]
	owners = frappe.get_all(
		"User",
		filters={"enabled": 1, "user_type": "System User", "name": ["not in", ["Administrator", "Guest"]]},
		pluck="full_name",
		order_by="full_name asc",
		limit_page_length=0,
	)
	me = frappe.db.get_value("User", frappe.session.user, "full_name") or frappe.session.user
	return {
		"statuses": statuses,
		"templates": [{"name": t.name, "status": t.get("custom_project_status")} for t in templates],
		"groups": groups,
		"owners": sorted(set(owners + [me])),
		"me": me,
		"can_create": bool(frappe.has_permission("Project", "create")),
	}


@frappe.whitelist()
def create_project(values):
	"""New project, with the tasks of the chosen template."""
	values = frappe.parse_json(values) or {}
	if not frappe.has_permission("Project", "create"):
		frappe.throw(_("You are not permitted to create projects."), frappe.PermissionError)
	project_name = (values.get("project_name") or "").strip()
	if not project_name:
		frappe.throw(_("Project Name is required."))

	doc = frappe.new_doc("Project")
	doc.project_name = project_name
	template = values.get("template") or None
	doc.project_template = template
	status = values.get("status")
	if not status and template and _has("Project Template", "custom_project_status"):
		status = frappe.db.get_value("Project Template", template, "custom_project_status")
	doc.custom_project_status = status or None
	doc.status = CLOSED_STATUS.get(status, "Open")
	doc.project_type = values.get("group") or None
	doc.custom_project_owner = values.get("owner") or None
	doc.expected_start_date = values.get("start_date") or nowdate()
	doc.expected_end_date = values.get("end_date") or None
	doc.notes = values.get("description") or None
	doc.custom_zoho_key = _next_key()

	opportunity = values.get("opportunity")
	if opportunity:
		opp = frappe.get_doc("Opportunity", opportunity)
		opp.check_permission("read")
		_link(doc, opp)
	if not doc.get("custom_client_id"):
		found = re.match(r"\s*(ShyamJi-\d+)", project_name)
		if found:
			doc.custom_client_id = found.group(1)
	doc.insert()
	return {"name": doc.name, "key": doc.custom_zoho_key}


def _link(project, opp):
	project.custom_opportunity = opp.name
	if opp.get("custom_client_id") and not project.get("custom_client_id"):
		project.custom_client_id = opp.custom_client_id
	if opp.opportunity_from == "Lead" and opp.party_name and _has("Project", "custom_lead"):
		project.custom_lead = opp.party_name
	if opp.opportunity_from == "Customer" and opp.party_name and not project.get("customer"):
		project.customer = opp.party_name


@frappe.whitelist()
def opportunity_projects(opportunity):
	if not frappe.has_permission("Opportunity", "read", opportunity):
		frappe.throw(_("Not permitted."), frappe.PermissionError)
	rows = frappe.get_all(
		"Project",
		filters={"custom_opportunity": opportunity},
		fields=PROJECT_FIELDS,
		order_by="creation desc",
		limit_page_length=0,
	)
	return [_project_row(r) for r in rows]


@frappe.whitelist()
def associate_project(opportunity, project):
	"""Attach a project that already exists to the opportunity."""
	opp = frappe.get_doc("Opportunity", opportunity)
	opp.check_permission("write")
	doc = frappe.get_doc("Project", project)
	doc.check_permission("write")
	values = {"custom_opportunity": opp.name}
	if opp.get("custom_client_id") and not doc.get("custom_client_id"):
		values["custom_client_id"] = opp.custom_client_id
	frappe.db.set_value("Project", doc.name, values)
	return doc.name


@frappe.whitelist()
def remove_association(project):
	doc = frappe.get_doc("Project", project)
	doc.check_permission("write")
	frappe.db.set_value("Project", doc.name, "custom_opportunity", None)
	return doc.name


def _list_order(name, position):
	found = re.match(r"\s*(\d+)", name or "")
	return (0, int(found.group(1)), position) if found else (1, position, position)


@frappe.whitelist()
def project_tasks(project):
	"""Tasks of a project, grouped by task list."""
	if not frappe.has_permission("Project", "read", project):
		frappe.throw(_("Not permitted."), frappe.PermissionError)
	fields = ["name", "subject", "type", "status", "exp_start_date", "exp_end_date"]
	if _has("Task", "custom_task_owner"):
		fields.append("custom_task_owner")
	rows = frappe.get_all(
		"Task",
		filters={"project": project, "is_template": 0},
		fields=fields,
		order_by="creation asc, name asc",
		limit_page_length=0,
	)
	lists = {}
	for row in rows:
		key = row.type or _("General")
		if key not in lists:
			lists[key] = {"list": key, "type": row.type, "position": len(lists), "tasks": [], "done": 0}
		group = lists[key]
		group["tasks"].append(
			{
				"name": row.name,
				"subject": row.subject,
				"status": row.status,
				"owner": row.get("custom_task_owner"),
				"start": str(row.exp_start_date) if row.exp_start_date else None,
				"end": str(row.exp_end_date) if row.exp_end_date else None,
			}
		)
		if row.status == "Completed":
			group["done"] += 1
	ordered = sorted(lists.values(), key=lambda g: _list_order(g["list"], g["position"]))
	return {
		"lists": ordered,
		"total": len(rows),
		"done": sum(g["done"] for g in ordered),
		"can_write": bool(frappe.has_permission("Task", "write")),
		"can_create": bool(frappe.has_permission("Task", "create")),
	}


# ---------------------------------------------------------------- one-time set-up


def _task_type(name):
	"""Task list name -> Task Type (names are matched without regard to case)."""
	name = (name or "").strip()[:140]
	if not name:
		return None
	found = frappe.db.sql("SELECT `name` FROM `tabTask Type` WHERE `name` = %s", (name,))
	if found:
		return found[0][0]
	doc = frappe.new_doc("Task Type")
	doc.name = name
	doc.flags.ignore_permissions = True
	doc.insert()
	return doc.name


@frappe.whitelist()
def setup_projects():
	"""Fields kept on a template, and the project number written the way the team reads it."""
	frappe.only_for("System Manager")
	from frappe.custom.doctype.custom_field.custom_field import create_custom_fields

	create_custom_fields(
		{
			"Project Template": [
				{
					"fieldname": "custom_project_status",
					"label": "Project Status",
					"fieldtype": "Data",
					"insert_after": "project_type",
				}
			]
		},
		ignore_validate=True,
	)
	frappe.db.sql(
		"UPDATE `tabProject` SET `custom_zoho_key` = CONCAT(%s, SUBSTRING(`custom_zoho_key`, 6)) WHERE `custom_zoho_key` LIKE 'EKKA-%%'",
		(KEY_PREFIX,),
	)
	return {"next": _next_key()}


@frappe.whitelist()
def import_template(template):
	"""Create one project template with its task lists and tasks. An existing one is left alone."""
	frappe.only_for("System Manager")
	template = frappe.parse_json(template)
	name = (template.get("name") or "").strip()
	if not name:
		frappe.throw(_("Template name is required."))
	status = template.get("status") or None
	if frappe.db.exists("Project Template", name):
		if status and _has("Project Template", "custom_project_status"):
			frappe.db.set_value("Project Template", name, "custom_project_status", status)
		return {"name": name, "created": 0, "tasks": 0}

	list_names = {str(l.get("id")): l.get("name") for l in template.get("lists") or []}
	list_seq = {str(l.get("id")): cint(l.get("seq")) for l in template.get("lists") or []}
	tasks = sorted(
		template.get("tasks") or [],
		key=lambda t: (list_seq.get(str(t.get("list")), 0), cint(t.get("seq"))),
	)
	rows = []
	for item in tasks:
		task = frappe.new_doc("Task")
		task.subject = html.unescape(item.get("name") or "").strip()[:140]
		task.is_template = 1
		task.status = "Template"
		task.type = _task_type(list_names.get(str(item.get("list"))))
		task.start = 0
		task.duration = 0
		task.description = item.get("description") or None
		task.flags.ignore_permissions = True
		task.insert()
		rows.append({"task": task.name, "subject": task.subject})

	doc = frappe.new_doc("Project Template")
	doc.name = name
	if _has("Project Template", "custom_project_status"):
		doc.custom_project_status = status
	for row in rows:
		doc.append("tasks", row)
	doc.flags.ignore_permissions = True
	doc.insert()
	return {"name": doc.name, "created": 1, "tasks": len(rows)}


@frappe.whitelist()
def reorder_template(template, lists):
	"""Put the tasks of a template in the order of its task lists (tasks keep their order inside a list)."""
	frappe.only_for("System Manager")
	lists = [(name or "").strip().lower() for name in frappe.parse_json(lists)]
	doc = frappe.get_doc("Project Template", template)
	types = dict(
		frappe.get_all("Task", filters={"name": ["in", [row.task for row in doc.tasks]]}, fields=["name", "type"], as_list=True)
	)

	def place(row):
		kind = (types.get(row.task) or "").strip().lower()
		return lists.index(kind) if kind in lists else len(lists)

	rows = sorted(doc.tasks, key=lambda row: (place(row), row.idx))
	for position, row in enumerate(rows, start=1):
		row.idx = position
	doc.tasks = rows
	doc.flags.ignore_permissions = True
	doc.save()
	return [types.get(row.task) for row in doc.tasks]


@frappe.whitelist()
def rename_template(old, new):
	frappe.only_for("System Manager")
	if frappe.db.exists("Project Template", old) and not frappe.db.exists("Project Template", new):
		frappe.rename_doc("Project Template", old, new, force=True)
		return new
	return None
