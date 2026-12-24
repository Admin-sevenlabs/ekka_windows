"""Reports and Analytics for the Ekka Windows CRM.

The dashboards and reports are described in ``analytics_spec.json`` (module,
measure, grouping, filters and date rules of every tile and report). This file
turns those descriptions into queries on the CRM records and returns plain
numbers for the browser to draw.
"""

import calendar
import json
import os
from datetime import datetime, timedelta

import frappe
from frappe import _
from frappe.utils import cint, flt, now_datetime

from ekka_windows.ekka_windows_core.pipeline import get_pipeline, stages_in

ALLOWED_ROLES = {"Sales User", "Sales Manager", "System Manager"}
WEEK_STARTS_ON_SUNDAY = True
EMPTY_LABEL = "None"

EXTRA_OPEN_STAGES = ["Unorganised Leads"]


def stage_order():
	return {stage: index for index, (stage, _p, _c, _colour) in enumerate(get_pipeline())}


def stage_colours():
	return {stage: colour for stage, _p, _c, colour in get_pipeline()}


def stage_names():
	return [stage for stage, _p, _c, _colour in get_pipeline()]


def stages_by_category(category):
	if category == "Open":
		return stages_in("Open") + EXTRA_OPEN_STAGES
	if category == "Closed Won":
		return stages_in("Won")
	if category == "Closed Lost":
		return stages_in("Lost")
	return None


DEFAULT_PIPELINE = "Standard (Standard)"


class NotAvailable(Exception):
	"""The tile uses something that has no counterpart in this system."""


def _owner(link_field, text_field):
	# the user's full name; records still waiting for an owner (held by Administrator)
	# show the earlier owner's name
	return (
		"COALESCE("
		"NULLIF((SELECT u.full_name FROM `tabUser` u WHERE u.name = t.{0} AND u.name != 'Administrator'), ''), "
		"NULLIF(t.{1}, ''), "
		"NULLIF((SELECT u.full_name FROM `tabUser` u WHERE u.name = t.{0}), ''))"
	).format(link_field, text_field)


def _created(zoho_field="custom_zoho_created_on"):
	return "COALESCE(TIMESTAMP(t.{0}), t.creation)".format(zoho_field)


# module -> table, always-on condition and the meaning of each field
MODULES = {
	"Leads": {
		"table": "tabLead",
		"doctype": "Lead",
		"base": "t.custom_converted = 0",
		"fields": {
			"Created_Time": {"sql": _created(), "kind": "datetime"},
			"Lead_Source": {"sql": "t.utm_source"},
			"Lead_Status": {"sql": "t.custom_lead_status"},
			"Industry": {"sql": "t.industry"},
			"Company_List": {"sql": "t.custom_business_unit"},
			"Owner": {"sql": _owner("lead_owner", "custom_zoho_owner")},
			"Converted__s": {"sql": "t.custom_converted", "kind": "check"},
			# no campaigns are in use, so every lead falls under "None"
			"Campaigns__r.Campaign_Name": {"sql": "NULL"},
		},
	},
	"Deals": {
		"table": "tabOpportunity",
		"doctype": "Opportunity",
		"fields": {
			"Created_Time": {"sql": _created(), "kind": "datetime"},
			"Closing_Date": {"sql": "t.expected_closing", "kind": "datetime"},
			"Amount": {"sql": "t.opportunity_amount", "kind": "currency"},
			"Stage": {"sql": "t.sales_stage", "kind": "stage"},
			"Owner": {"sql": _owner("opportunity_owner", "custom_zoho_owner")},
			"Lead_Source": {"sql": "t.utm_source"},
			"Company_Lists": {"sql": "t.custom_business_unit"},
			"Pipeline": {"sql": "COALESCE(NULLIF(t.custom_pipeline, ''), '" + DEFAULT_PIPELINE + "')"},
		},
	},
	"Accounts": {
		"table": "tabCustomer",
		"doctype": "Customer",
		"fields": {
			"Created_Time": {"sql": _created(), "kind": "datetime"},
			"Owner": {"sql": _owner("account_manager", "custom_zoho_owner")},
		},
	},
	"Calls": {
		"table": "tabSales Call",
		"doctype": "Sales Call",
		"fields": {
			"Created_Time": {"sql": "COALESCE(t.call_start_time, t.creation)", "kind": "datetime"},
			"Call_Start_Time": {"sql": "t.call_start_time", "kind": "datetime"},
			"Call_Purpose": {"sql": "t.call_purpose"},
			"Owner": {"sql": "NULLIF(t.call_owner, '')"},
		},
	},
	"Events": {
		"table": "tabEvent",
		"doctype": "Event",
		"fields": {
			"Created_Time": {"sql": _created(), "kind": "datetime"},
			"Start_DateTime": {"sql": "t.starts_on", "kind": "datetime"},
			"Owner": {"sql": _owner("owner", "custom_zoho_owner")},
		},
	},
	"Tasks": {
		"table": "tabGlass Order",
		"doctype": "Glass Order",
		"fields": {
			"Created_Time": {"sql": "COALESCE(t.order_placed_on, t.creation)", "kind": "datetime"},
			"Closed_Time": {"sql": "NULL", "kind": "datetime"},
			"Due_Date": {"sql": "t.order_place_date", "kind": "datetime"},
			"Status": {"sql": "t.order_status"},
			"Owner": {"sql": "NULLIF(t.record_owner, '')"},
		},
	},
}

COMPARE_LABELS = {
	"${LASTMONTH_RELATIVE}": "Last Month Relative",
	"${LASTMONTH}": "Last Month",
	"${YESTERDAY_RELATIVE}": "Yesterday Relative",
	"${LASTWEEK_RELATIVE}": "Last Week Relative",
	"${LASTYEAR_RELATIVE}": "Last Year Relative",
}
BUCKET_LABELS = {
	"${THISMONTH}": "This Month",
	"${LASTMONTH}": "Previous Month",
	"${LASTMONTH_RELATIVE}": "Previous Month",
	"${THISYEAR}": "This Year",
	"${LASTYEAR_RELATIVE}": "Last Year",
	"${TODAY}": "Today",
	"${YESTERDAY_RELATIVE}": "Yesterday",
	"${THISWEEK}": "This Week",
	"${LASTWEEK_RELATIVE}": "Last Week",
}


# ---------------------------------------------------------------- spec


def _spec():
	spec = getattr(frappe.local, "ekka_analytics_spec", None)
	if spec is None:
		path = os.path.join(os.path.dirname(__file__), "analytics_spec.json")
		with open(path, encoding="utf-8") as handle:
			spec = json.load(handle)
		frappe.local.ekka_analytics_spec = spec
	return spec


def _check_access():
	if not ALLOWED_ROLES.intersection(frappe.get_roles()):
		frappe.throw(_("You do not have access to Reports and Analytics."), frappe.PermissionError)


# ---------------------------------------------------------------- dates


def _shift_months(moment, months):
	month_index = moment.year * 12 + (moment.month - 1) + months
	year, month = divmod(month_index, 12)
	month += 1
	day = min(moment.day, calendar.monthrange(year, month)[1])
	return moment.replace(year=year, month=month, day=day)


def _date_range(macro, now):
	"""Return (start, end, end_is_inclusive) for a date keyword."""
	today = now.replace(hour=0, minute=0, second=0, microsecond=0)
	month_start = today.replace(day=1)
	year_start = today.replace(month=1, day=1)
	days_from_week_start = (today.weekday() + 1) % 7 if WEEK_STARTS_ON_SUNDAY else today.weekday()
	week_start = today - timedelta(days=days_from_week_start)

	if macro == "${TODAY}":
		return today, today + timedelta(days=1), False
	if macro == "${YESTERDAY_RELATIVE}":
		return today - timedelta(days=1), now - timedelta(days=1), True
	if macro == "${YESTERDAYMINUS}":
		return None, today, False
	if macro == "${THISWEEK}":
		return week_start, week_start + timedelta(days=7), False
	if macro == "${LASTWEEK_RELATIVE}":
		return week_start - timedelta(days=7), now - timedelta(days=7), True
	if macro == "${THISMONTH}":
		return month_start, _shift_months(month_start, 1), False
	if macro == "${LASTMONTH}":
		return _shift_months(month_start, -1), month_start, False
	if macro == "${LASTMONTH_RELATIVE}":
		return _shift_months(month_start, -1), _shift_months(now, -1), True
	if macro == "${THISYEAR}":
		return year_start, year_start.replace(year=year_start.year + 1), False
	if macro == "${LASTYEAR_RELATIVE}":
		return year_start.replace(year=year_start.year - 1), _shift_months(now, -12), True
	raise NotAvailable("date keyword " + macro)


def _parse_moment(value):
	# "2000-01-01T00:00:00+05:30" -> local date and time
	text = str(value)[:19].replace("T", " ")
	return datetime.strptime(text, "%Y-%m-%d %H:%M:%S")


# ---------------------------------------------------------------- the user filter of a dashboard


def owner_literal():
	"""The user a dashboard is filtered to, as a quoted value safe inside a statement with placeholders."""
	name = getattr(frappe.local, "ekka_analytics_owner", None)
	if not name:
		return None
	return frappe.db.escape(name).replace("%", "%%")


def _owner_condition(meta):
	literal = owner_literal()
	info = (meta.get("fields") or {}).get("Owner")
	if not literal or not info:
		return None
	return "{0} = {1}".format(info["sql"], literal)


# ---------------------------------------------------------------- conditions


class Query:
	def __init__(self, module, now):
		if module not in MODULES:
			raise NotAvailable("module " + str(module))
		self.module = module
		self.meta = MODULES[module]
		self.now = now
		self.params = []
		self.includes_converted = False

	def field(self, name):
		info = self.meta["fields"].get(name)
		if not info:
			raise NotAvailable("field {0} of {1}".format(name, self.module))
		return info

	def param(self, value):
		self.params.append(value)
		return "%s"

	def in_list(self, values):
		return "(" + ", ".join(self.param(v) for v in values) + ")"

	def condition(self, crit):
		if not crit:
			return None
		if "group" in crit:
			parts = [self.condition(c) for c in crit["group"]]
			parts = [p for p in parts if p]
			if not parts:
				return None
			joiner = " OR " if crit.get("op") == "or" else " AND "
			return "(" + joiner.join(parts) + ")"

		name, comparator, value = crit["f"], crit["c"], crit.get("v")

		if name == "Converted_Contact.Deals__r.Stage":
			stages = value if isinstance(value, list) else [value]
			return (
				"EXISTS (SELECT 1 FROM `tabOpportunity` o WHERE o.opportunity_from = 'Lead' "
				"AND o.party_name = t.name AND o.sales_stage IN " + self.in_list(stages) + ")"
			)

		info = self.field(name)
		kind = info.get("kind")
		sql = info["sql"]

		if kind == "check":
			self.includes_converted = True
			wanted = 1 if value in (True, 1, "true") else 0
			return "{0} {1} {2}".format(sql, "=" if comparator == "equal" else "!=", wanted)

		if isinstance(value, str) and value.startswith("${CATEGORY."):
			category = value[len("${CATEGORY.") : -1]
			negate = comparator == "not_equal"
			stages = stages_by_category(category)
			if stages is None:
				raise NotAvailable("stage category " + category)
			return "{0} {1} {2}".format(sql, "NOT IN" if negate else "IN", self.in_list(stages))

		if isinstance(value, str) and value.startswith("${AGEINDAYS}"):
			days = cint(value.split("+")[-1])
			oldest = self.now.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=days)
			return "{0} >= {1}".format(sql, self.param(oldest))

		if value == "${EMPTY}":
			empty = "({0} IS NULL OR {0} = '' OR {0} = 0)".format(sql)
			return empty if comparator == "equal" else "NOT " + empty

		if isinstance(value, str) and value.startswith("${"):
			start, end, inclusive = _date_range(value, self.now)
			parts = []
			if start is not None:
				parts.append("{0} >= {1}".format(sql, self.param(start)))
			parts.append("{0} {1} {2}".format(sql, "<=" if inclusive else "<", self.param(end)))
			inside = "(" + " AND ".join(parts) + ")"
			return inside if comparator == "equal" else "NOT " + inside

		if comparator == "between":
			return "({0} >= {1} AND {0} <= {2})".format(
				sql, self.param(_parse_moment(value[0])), self.param(_parse_moment(value[1]))
			)

		if comparator == "equal":
			if isinstance(value, list):
				return "{0} IN {1}".format(sql, self.in_list(value))
			return "{0} = {1}".format(sql, self.param(value))

		if comparator == "not_equal":
			if isinstance(value, list):
				return "({0} IS NULL OR {0} NOT IN {1})".format(sql, self.in_list(value))
			return "({0} IS NULL OR {0} != {1})".format(sql, self.param(value))

		raise NotAvailable("comparison " + str(comparator))


# ---------------------------------------------------------------- one tile


def _month_label(value):
	year, month = value.split("-")
	return "{0} {1}".format(calendar.month_name[cint(month)], year)


def _sort_groups(groups, dimension, by_value):
	kind = dimension.get("kind")
	if kind == "bucket":
		groups.sort(key=lambda g: g["key"])
	elif kind == "month":
		groups.sort(key=lambda g: g["key"] or "")
	elif by_value:
		groups.sort(key=lambda g: -(g["values"][0] or 0))
	elif kind == "stage":
		order_of = stage_order()
		groups.sort(key=lambda g: (order_of.get(g["key"], 999), g["label"]))
	else:
		groups.sort(key=lambda g: (g["key"] in (None, ""), (g["label"] or "").lower()))


def _run_component(component, now):
	"""Return {"total": [...], "groups": [...], "measures": [...]} for one tile."""
	query = Query(component.get("module"), now)
	wheres = []
	selects = []
	dimensions = []

	for group in component.get("group") or []:
		name = group["f"]
		if name.startswith("{{bucket"):
			cases = (component.get("buckets") or [[]])[0]
			conditions = [query.condition(case["crit"]) for case in cases]
			expression = "CASE " + " ".join("WHEN {0} THEN {1}".format(c, i) for i, c in enumerate(conditions)) + " END"
			# the same conditions again for the filter, with their own values
			wheres.append("(" + " OR ".join(query.condition(case["crit"]) for case in cases) + ")")
			labels = []
			for case in cases:
				value = (case["crit"] or {}).get("v")
				labels.append(BUCKET_LABELS.get(value) if isinstance(value, str) else None)
			dimensions.append({"kind": "bucket", "sql": expression, "labels": labels})
			continue
		info = query.field(name)
		if group.get("gran") == "month":
			# no percent signs here: they would clash with the value placeholders
			month_sql = "CONCAT(YEAR({0}), '-', LPAD(MONTH({0}), 2, '0'))".format(info["sql"])
			dimensions.append({"kind": "month", "sql": month_sql})
		else:
			dimensions.append({"kind": info.get("kind") or "text", "sql": info["sql"], "label": group.get("label")})

	measures = []
	for aggregate in component.get("aggs") or []:
		if aggregate["fn"] == "count":
			selects.append("COUNT(*)")
			measures.append({"label": "Record Count", "currency": False})
		elif aggregate["fn"] == "sum":
			info = query.field(aggregate["f"])
			selects.append("SUM({0})".format(info["sql"]))
			measures.append({"label": "Sum of " + (aggregate.get("label") or aggregate["f"]), "currency": info.get("kind") == "currency"})
		else:
			raise NotAvailable("measure " + str(aggregate["fn"]))
	if not selects:
		raise NotAvailable("no measure")

	# the dimension and bucket placeholders come first in the statement, so build the
	# rest with a second parameter list and join the two in statement order
	head_params = query.params
	query.params = []
	for crit in (component.get("filters"), component.get("date_filter")):
		condition = query.condition(crit)
		if condition:
			wheres.append(condition)
	tail_params = query.params

	joins_converted = any(relation.startswith("Converted_Contact") for relation in component.get("joins") or [])
	if joins_converted:
		wheres.append("t.custom_converted = 1")
	elif query.meta.get("base") and not query.includes_converted:
		wheres.append(query.meta["base"])

	owner_condition = _owner_condition(query.meta)
	if owner_condition:
		wheres.append(owner_condition)

	if component.get("type") == "comparator":
		# the month it is now and the three before it
		first_month = _shift_months(now.replace(day=1), -3).strftime("%Y-%m")
		this_month = now.strftime("%Y-%m")
		wheres.append("{0} BETWEEN %s AND %s".format(dimensions[0]["sql"]))
		tail_params = tail_params + [first_month, this_month]

	# statement order: dimension expressions, then the bucket filter, then the rest
	dimension_sql = [d["sql"] for d in dimensions]
	bucket_dimensions = [d for d in dimensions if d["kind"] == "bucket"]
	if bucket_dimensions:
		half = len(head_params) // 2
		select_params, bucket_where_params = head_params[:half], head_params[half:]
	else:
		select_params, bucket_where_params = head_params, []

	statement = "SELECT {0} FROM `{1}` t".format(", ".join(dimension_sql + selects), query.meta["table"])
	if wheres:
		statement += " WHERE " + " AND ".join(wheres)
	if dimensions:
		statement += " GROUP BY " + ", ".join(str(i + 1) for i in range(len(dimensions)))
	rows = frappe.db.sql(statement, tuple(select_params + bucket_where_params + tail_params))

	count_measures = len(selects)

	def add(target, values):
		for index in range(count_measures):
			target[index] = (target[index] or 0) + flt(values[index] or 0)

	total = [None] * count_measures
	top = {}
	for row in rows:
		keys, values = row[: len(dimensions)], row[len(dimensions) :]
		if dimensions and dimensions[0]["kind"] == "bucket" and keys[0] is None:
			continue
		add(total, values)
		level = top
		for depth, key in enumerate(keys):
			node = level.setdefault(key, {"key": key, "values": [None] * count_measures, "children": {}})
			add(node["values"], values)
			level = node["children"]

	by_value = component.get("viz") in ("scorecard", "scorecard_bar")

	def finish(level, depth):
		if depth >= len(dimensions):
			return []
		dimension = dimensions[depth]
		groups = []
		for node in level.values():
			key = node["key"]
			if dimension["kind"] == "bucket":
				label = (dimension["labels"][cint(key)] if cint(key) < len(dimension["labels"]) else None) or "Period {0}".format(cint(key) + 1)
			elif dimension["kind"] == "month":
				label = _month_label(key) if key else EMPTY_LABEL
			else:
				label = key if key not in (None, "") else EMPTY_LABEL
			group = {"key": key, "label": label, "values": node["values"]}
			if dimension["kind"] == "stage":
				group["colour"] = stage_colours().get(key)
			children = finish(node["children"], depth + 1)
			if children:
				group["children"] = children
			groups.append(group)
		_sort_groups(groups, dimension, by_value)
		return groups

	groups = finish(top, 0)

	max_rows = cint(component.get("max_rows") or -1)
	if max_rows > 0 and dimensions:
		if dimensions[0]["kind"] == "bucket" and len(dimensions) > 1:
			# keep the top rows of the first period, and the same rows in the other periods
			if groups and groups[0]["key"] == 0:
				keep = [child["key"] for child in groups[0].get("children", [])[:max_rows]]
			else:
				keep = []
			for group in groups:
				group["children"] = [c for c in group.get("children", []) if c["key"] in keep] if keep else group.get("children", [])[:max_rows]
		elif dimensions[0]["kind"] != "bucket":
			groups = groups[:max_rows]

	return {"total": total, "groups": groups, "measures": measures, "dimensions": [d["kind"] for d in dimensions]}


def _component_result(component, now):
	result = {
		"name": component["name"],
		"type": component["type"],
		"viz": component.get("viz"),
		"grid": component.get("grid"),
		"objective": component.get("objective"),
		"target": component.get("target"),
	}
	buckets = component.get("buckets") or []
	if buckets and len(buckets[0]) > 1:
		value = (buckets[0][1]["crit"] or {}).get("v")
		if isinstance(value, str):
			result["compare_label"] = COMPARE_LABELS.get(value)

	if component.get("sub"):
		result["sub"] = [_component_result(child, now) for child in component["sub"]]
		return result

	try:
		result.update(_run_component(component, now))
	except NotAvailable as reason:
		result.update({"total": [None], "groups": [], "measures": [], "dimensions": [], "empty_reason": str(reason)})
	return result


# ---------------------------------------------------------------- dashboards


@frappe.whitelist()
def get_dashboards():
	_check_access()
	from ekka_windows.ekka_windows_core import analytics_builder

	return analytics_builder.dashboard_list()


@frappe.whitelist()
def run_dashboard(name, owner=None):
	_check_access()
	from ekka_windows.ekka_windows_core import analytics_builder

	now = now_datetime()
	out = analytics_builder.assemble(name, now, owner)
	if out is None:
		frappe.throw(_("Dashboard {0} was not found.").format(name))
	out["refreshed"] = now.strftime("%Y-%m-%d %H:%M:%S")
	return out


# ---------------------------------------------------------------- reports

REPORT_FOLDERS = {"Deals": "Opportunity Reports", "Fabricators": "Vendor Reports"}

REPORT_MODULES = {
	"Deals": {
		"table": "tabOpportunity",
		"doctype": "Opportunity",
		"joins": "LEFT JOIN `tabCustomer` c ON c.name = t.custom_account_name",
		"fields": {
			"Deal_Name": {"sql": "t.title", "link": "name"},
			"Amount_Received": {"sql": "t.custom_advance_received", "type": "currency"},
			"Next_Step": {"sql": "t.custom_bill_to_party"},
			"Account_Name": {"sql": "c.customer_name"},
			"Account_Name.Account_Name": {"sql": "c.customer_name"},
			"Shyam_ji_lead_ID": {"sql": "t.custom_client_id"},
			"Location": {"sql": "t.custom_location"},
			"Type": {"sql": "t.custom_gst_applied"},
			"Pending_Amount": {"sql": "t.custom_pending_amount", "type": "currency"},
			"Amount": {"sql": "t.opportunity_amount", "type": "currency"},
			"Stage": {"sql": "t.sales_stage"},
			"Owner": {"sql": _owner("opportunity_owner", "custom_zoho_owner")},
			"Phone_1": {"sql": "t.custom_mobile"},
			"Description": {"sql": "t.custom_description"},
			"Created_Time": {"sql": _created(), "type": "datetime"},
			"Modified_Time": {"sql": "t.modified", "type": "datetime"},
			"Company_Lists": {"sql": "t.custom_business_unit"},
		},
	},
	"Fabricators": {
		"table": "tabFabricator Lead",
		"doctype": "Fabricator Lead",
		"joins": "LEFT JOIN `tabLead` l ON l.name = t.lead",
		"fields": {
			"Name": {"sql": "t.party_name", "link": "name"},
			"Fabricators_used_for": {"sql": "t.used_for"},
			"Lead_Name": {"sql": "l.lead_name"},
			"Status": {"sql": "t.product_type"},
		},
	},
}


def _report(name):
	for report in _spec()["reports"]:
		if report["name"] == name:
			return report
	frappe.throw(_("Report {0} was not found.").format(name))


@frappe.whitelist()
def get_reports():
	_check_access()
	from ekka_windows.ekka_windows_core import analytics_builder

	made = analytics_builder.custom_reports()
	changed = {row["name"]: row for row in made if row.get("standard")}
	out = []
	for report in _spec()["reports"]:
		out.append(changed.get(report["name"]) or {
			"name": report["name"],
			"description": report.get("desc"),
			"folder": REPORT_FOLDERS.get(report["module"], ""),
			"type": report["type"],
		})
	return out + [row for row in made if not row.get("standard")]


@frappe.whitelist()
def run_report(name):
	_check_access()
	from ekka_windows.ekka_windows_core import analytics_builder

	# a report made by a user, or a standard report a user has changed
	made = analytics_builder.run_custom_report(name)
	if made:
		return made
	report = _report(name)
	module = REPORT_MODULES[report["module"]]
	fields = module["fields"]
	params = []
	wheres = []

	if report.get("stages"):
		wheres.append("t.sales_stage IN (" + ", ".join(["%s"] * len(report["stages"])) + ")")
		params.extend(report["stages"])

	if report.get("filter"):
		field_name, comparator, value = report["filter"]
		sql = fields[field_name]["sql"]
		if value == "${EMPTY}":
			empty = "({0} IS NULL OR {0} = 0)".format(sql)
			wheres.append(empty if comparator == "equal" else "NOT " + empty)
		else:
			wheres.append("{0} {1} %s".format(sql, "=" if comparator == "equal" else "!="))
			params.append(value)

	group_field = (report.get("group") or [None])[0]
	columns = []
	selects = ["t.name"]
	for field_name, label in zip(report["cols"], report["labels"]):
		info = fields[field_name]
		selects.append(info["sql"])
		columns.append({"label": label, "type": info.get("type") or "text", "link": bool(info.get("link"))})
	if group_field:
		selects.append(fields[group_field]["sql"])

	order = []
	if group_field:
		if group_field == "Stage":
			order_params = stage_names()
			order.append("FIELD(t.sales_stage, " + ", ".join(["%s"] * len(order_params)) + ")")
		else:
			order.append("{0} IS NULL, {0}".format(fields[group_field]["sql"]))
			order_params = []
	else:
		order_params = []
	if report.get("sort"):
		order.append("{0} {1}".format(fields[report["sort"][0]]["sql"], "DESC" if report["sort"][1] == "desc" else "ASC"))
	order.append("t.modified DESC")

	statement = "SELECT {0} FROM `{1}` t {2}".format(", ".join(selects), module["table"], module.get("joins") or "")
	if wheres:
		statement += " WHERE " + " AND ".join(wheres)
	statement += " ORDER BY " + ", ".join(order)
	data = frappe.db.sql(statement, tuple(params + order_params))

	rows = []
	for row in data:
		values = list(row[1 : 1 + len(columns)])
		for index, column in enumerate(columns):
			if column["type"] == "datetime" and values[index]:
				values[index] = str(values[index])[:16]
			elif column["type"] == "currency" and values[index] is not None:
				values[index] = flt(values[index])
		entry = {"name": row[0], "values": values}
		if group_field:
			entry["group"] = row[-1] if row[-1] not in (None, "") else EMPTY_LABEL
		rows.append(entry)

	group_label = None
	if group_field:
		group_label = "Account Name" if group_field.startswith("Account_Name") else "Stage"

	sum_columns = []
	for function, field_name in report.get("aggr") or []:
		if function == "sum" and field_name in report["cols"]:
			sum_columns.append(report["cols"].index(field_name))

	return {
		"name": report["name"],
		"description": report.get("desc"),
		"type": report["type"],
		"folder": REPORT_FOLDERS.get(report["module"], ""),
		"doctype": module["doctype"],
		"columns": columns,
		"rows": rows,
		"group_label": group_label,
		"sum_columns": sum_columns,
		"standard": True,
		"definition": analytics_builder.fixed_definition(report),
		"refreshed": now_datetime().strftime("%Y-%m-%d %H:%M:%S"),
	}
