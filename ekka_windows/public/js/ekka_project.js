// Ekka Windows: projects - New Project form, projects on the opportunity, tasks by task list, list tabs
frappe.provide("ekka_windows");

(function () {
	const API = "ekka_windows.ekka_windows_core.projects.";
	const STATUS_COLOUR = "#73E3F5";
	const TASK_STATUSES = ["Open", "Working", "Pending Review", "Completed", "Cancelled"];
	const TASK_COLOURS = { Open: "#8CC63F", Working: "#F5A623", "Pending Review": "#7C6FF0", Overdue: "#E5534B", Completed: "#9AA5B1", Cancelled: "#C9CED4" };

	const esc = function (value) {
		return frappe.utils.escape_html(value === null || value === undefined ? "" : String(value));
	};
	const day = function (value) {
		return value ? frappe.datetime.str_to_user(String(value).slice(0, 10)) : "";
	};
	const percent = function (value) {
		return Math.round(Number(value || 0)) + "%";
	};

	// ------------------------------------------------------------ New Project

	ekka_windows.new_project = function (opts) {
		opts = opts || {};
		frappe.call({ method: API + "get_setup" }).then(function (r) {
			const setup = r.message || {};
			if (!setup.can_create) {
				frappe.msgprint(__("You are not permitted to create projects."));
				return;
			}
			const status_of = {};
			(setup.templates || []).forEach(function (t) { status_of[t.name] = t.status; });
			const dialog = new frappe.ui.Dialog({
				title: __("New Project"),
				fields: [
					{ fieldname: "project_name", label: __("Project Name"), fieldtype: "Data", reqd: 1, default: opts.project_name || "" },
					{
						fieldname: "template", label: __("Project Template"), fieldtype: "Select",
						options: [""].concat((setup.templates || []).map(function (t) { return t.name; })),
						onchange: function () {
							const status = status_of[dialog.get_value("template")];
							if (status) dialog.set_value("status", status);
						},
					},
					{ fieldname: "owner", label: __("Owner"), fieldtype: "Select", options: setup.owners || [], default: setup.me },
					{ fieldtype: "Column Break" },
					{ fieldname: "start_date", label: __("Start Date"), fieldtype: "Date", default: frappe.datetime.get_today() },
					{ fieldname: "end_date", label: __("End Date"), fieldtype: "Date" },
					{ fieldname: "group", label: __("Project Group"), fieldtype: "Select", options: [""].concat(setup.groups || []) },
					{ fieldname: "status", label: __("Status"), fieldtype: "Select", options: [""].concat(setup.statuses || []) },
					{ fieldtype: "Section Break" },
					{ fieldname: "description", label: __("Project Overview"), fieldtype: "Small Text" },
				],
				primary_action_label: __("Add"),
				primary_action: function (values) {
					if (values.end_date && values.start_date && values.end_date < values.start_date) {
						frappe.msgprint(__("End Date cannot be before Start Date."));
						return;
					}
					values.opportunity = opts.opportunity || null;
					dialog.hide();
					frappe.call({
						method: API + "create_project",
						args: { values: values },
						freeze: true,
						freeze_message: __("Creating the project and its tasks..."),
					}).then(function (res) {
						if (!res.message) return;
						frappe.show_alert({ message: __("Project {0} created", [res.message.key || res.message.name]), indicator: "green" });
						if (opts.after) opts.after(res.message);
						else frappe.set_route("Form", "Project", res.message.name);
					});
				},
			});
			dialog.show();
		});
	};

	// ------------------------------------------------------------ projects of an opportunity

	const project_table = function (rows, with_remove) {
		let html =
			"<table><thead><tr><th>ID</th><th>Project Name</th><th>%</th><th>Owner</th><th>Status</th><th>Start Date</th><th>End Date</th>" +
			(with_remove ? "<th></th>" : "") + "</tr></thead><tbody>";
		rows.forEach(function (p) {
			html +=
				"<tr><td>" + esc(p.key || p.name) + '</td><td><a href="' + frappe.utils.get_form_link("Project", p.name) + '">' + esc(p.project_name) +
				"</a></td><td>" + percent(p.percent) + "</td><td>" + esc(p.owner) + "</td><td>" +
				(p.status ? '<span class="ekka-stage-pill" style="background:' + STATUS_COLOUR + ';color:#1f272e">' + esc(p.status) + "</span>" : "") +
				"</td><td>" + esc(day(p.start)) + "</td><td>" + esc(day(p.end)) + "</td>" +
				(with_remove ? '<td><a href="#" class="ekka-proj-remove" data-project="' + esc(p.name) + '">' + __("Remove") + "</a></td>" : "") + "</tr>";
		});
		if (!rows.length) html += '<tr><td colspan="8" class="ekka-tile-empty">No records found</td></tr>';
		return html + "</tbody></table>";
	};

	ekka_windows.opportunity_projects = function (frm) {
		const tab = frm.layout.tabs && frm.layout.tabs[0] && frm.layout.tabs[0].wrapper;
		const $home = tab ? $(tab) : $(frm.layout.wrapper);
		$(frm.layout.wrapper).find(".ekka-proj-box").remove();
		if (frm.is_new()) return;
		const $box = $(
			'<div class="ekka-proj-box"><div class="ekka-proj-head"><span class="ekka-proj-title">Projects</span><span class="ekka-proj-actions">' +
			'<button class="btn btn-xs btn-default ekka-proj-new">New Project</button> ' +
			'<button class="btn btn-xs btn-default ekka-proj-link">Associate Project</button></span></div><div class="ekka-rep-table"></div></div>'
		).appendTo($home);
		const load = function () {
			frappe.call({ method: API + "opportunity_projects", args: { opportunity: frm.doc.name } }).then(function (r) {
				$box.find(".ekka-rep-table").html(project_table(r.message || [], true));
			});
		};
		load();
		$box.on("click", ".ekka-proj-new", function () {
			const client = frm.doc.custom_client_id || "";
			const title = frm.doc.title || frm.doc.customer_name || "";
			ekka_windows.new_project({
				opportunity: frm.doc.name,
				project_name: (client ? client + " ( " : "") + title + (client ? " )" : ""),
				after: load,
			});
		});
		$box.on("click", ".ekka-proj-link", function () {
			frappe.prompt(
				[{ fieldname: "project", label: __("Project"), fieldtype: "Link", options: "Project", reqd: 1 }],
				function (values) {
					frappe.call({ method: API + "associate_project", args: { opportunity: frm.doc.name, project: values.project } }).then(load);
				},
				__("Associate Project"),
				__("Associate")
			);
		});
		$box.on("click", ".ekka-proj-remove", function (e) {
			e.preventDefault();
			const project = $(this).attr("data-project");
			frappe.confirm(__("Remove this project from the opportunity? The project itself is kept."), function () {
				frappe.call({ method: API + "remove_association", args: { project: project } }).then(load);
			});
		});
	};

	// ------------------------------------------------------------ tasks of a project

	ekka_windows.project_tasks = function (frm) {
		// the tab that holds the project name is the one people see first
		const field = frm.fields_dict.project_name;
		const tab = field && field.tab && field.tab.wrapper;
		const $home = tab ? $(tab) : $(frm.layout.wrapper);
		$(frm.layout.wrapper).find(".ekka-proj-box").remove();
		if (frm.is_new()) return;
		const $box = $(
			'<div class="ekka-proj-box"><div class="ekka-proj-head"><span class="ekka-proj-title">Tasks</span><span class="ekka-proj-count"></span>' +
			'<span class="ekka-proj-actions"><button class="btn btn-xs btn-primary ekka-task-add" data-list="">Add Task</button></span></div>' +
			'<div class="ekka-task-lists"></div></div>'
		).appendTo($home);

		const render = function (data) {
			$box.find(".ekka-proj-count").text(data.total ? " " + data.done + " / " + data.total + " closed" : "");
			$box.find(".ekka-task-add").toggle(!!data.can_create);
			let html = "";
			(data.lists || []).forEach(function (group) {
				html +=
					'<div class="ekka-task-list"><div class="ekka-task-list-head"><span class="ekka-task-caret">&#9662;</span> ' + esc(group.list) +
					' <span class="ekka-task-list-count">(' + group.tasks.length + ")</span>" +
					(data.can_create ? '<a href="#" class="ekka-task-add ekka-task-add-in" data-list="' + esc(group.type || "") + '">Add Task</a>' : "") +
					'</div><div class="ekka-rep-table"><table><thead><tr><th>ID</th><th>Task Name</th><th>Owner</th><th>Status</th><th>Start Date</th><th>Due Date</th></tr></thead><tbody>';
				group.tasks.forEach(function (t) {
					const colour = TASK_COLOURS[t.status] || "#e2e6e9";
					let status = '<span class="ekka-stage-pill" style="background:' + colour + ';color:#fff">' + esc(t.status) + "</span>";
					if (data.can_write) {
						const options = TASK_STATUSES.concat(TASK_STATUSES.indexOf(t.status) < 0 ? [t.status] : []);
						status =
							'<select class="ekka-task-status" data-task="' + esc(t.name) + '" style="background:' + colour + '">' +
							options.map(function (o) { return "<option" + (o === t.status ? " selected" : "") + ">" + esc(o) + "</option>"; }).join("") + "</select>";
					}
					html +=
						"<tr><td>" + esc(t.name.replace(/^TASK-\d+-/, "T")) + '</td><td><a href="' + frappe.utils.get_form_link("Task", t.name) + '">' + esc(t.subject) +
						"</a></td><td>" + esc(t.owner || "Unassigned") + "</td><td>" + status + "</td><td>" + esc(day(t.start)) + "</td><td>" + esc(day(t.end)) + "</td></tr>";
				});
				html += "</tbody></table></div></div>";
			});
			if (!(data.lists || []).length) html = '<div class="ekka-tile-empty">No tasks found</div>';
			$box.find(".ekka-task-lists").html(html);
		};
		const load = function () {
			return frappe.call({ method: API + "project_tasks", args: { project: frm.doc.name } }).then(function (r) { render(r.message || {}); });
		};
		load();

		$box.on("click", ".ekka-task-list-head", function (e) {
			if ($(e.target).hasClass("ekka-task-add")) return;
			$(this).parent().toggleClass("ekka-closed");
		});
		$box.on("click", ".ekka-task-add", function (e) {
			e.preventDefault();
			e.stopPropagation();
			const list = $(this).attr("data-list");
			// add the task without leaving the project
			const dialog = new frappe.ui.Dialog({
				title: __("New Task"),
				fields: [
					{ fieldname: "subject", label: __("Task Name"), fieldtype: "Data", reqd: 1 },
					{ fieldname: "exp_start_date", label: __("Start Date"), fieldtype: "Date" },
					{ fieldname: "exp_end_date", label: __("Due Date"), fieldtype: "Date" },
					{ fieldname: "description", label: __("Description"), fieldtype: "Small Text" },
				],
				primary_action_label: __("Add"),
				primary_action: function (values) {
					if (values.exp_end_date && values.exp_start_date && values.exp_end_date < values.exp_start_date) {
						frappe.msgprint(__("Due Date cannot be before Start Date."));
						return;
					}
					const doc = Object.assign({ doctype: "Task", project: frm.doc.name }, values);
					if (list) doc.type = list;
					frappe.call({ method: "frappe.client.insert", args: { doc: doc }, freeze: true }).then(function () {
						dialog.hide();
						load();
					});
				},
			});
			dialog.show();
		});
		$box.on("change", ".ekka-task-status", function () {
			const $select = $(this);
			frappe.call({
				method: "frappe.client.set_value",
				args: { doctype: "Task", name: $select.attr("data-task"), fieldname: "status", value: $select.val() },
			}).then(function () {
				load();
				if (!frm.is_dirty()) frm.reload_doc();
			}, load);
		});
	};

	frappe.ui.form.on("Opportunity", {
		refresh: function (frm) { ekka_windows.opportunity_projects(frm); },
	});
	frappe.ui.form.on("Project", {
		refresh: function (frm) { ekka_windows.project_tasks(frm); },
	});

	// ------------------------------------------------------------ list tabs

	const TABS = [
		{ label: "Active Projects", doctype: "Project" },
		{ label: "Project Templates", doctype: "Project Template" },
		{ label: "Project Groups", doctype: "Project Type" },
	];

	const decorate = function (listview) {
		const $main = listview.$page.find(".layout-main-section").first();
		if (!$main.length) return;
		$main.children(".ekka-proj-tabs").remove();
		const $tabs = $('<div class="ekka-proj-tabs"></div>').prependTo($main);
		TABS.forEach(function (tab) {
			$('<a href="#"></a>').text(tab.label).toggleClass("ekka-on", tab.doctype === listview.doctype).appendTo($tabs).on("click", function (e) {
				e.preventDefault();
				frappe.set_route("List", tab.doctype);
			});
		});
		if (listview.doctype === "Project Type" && listview.filter_area) {
			// the built-in groups that are not in use stay out of the list
			const unused = ["Internal", "External", "Other"];
			const has = (listview.filter_area.get() || []).some(function (f) { return f[1] === "name" && f[2] === "not in"; });
			if (!has) listview.filter_area.add([["Project Type", "name", "not in", unused]]);
		}
		if (listview.doctype === "Project" && frappe.model.can_create("Project")) {
			// the list re-draws its button after every refresh, so replace what it draws
			listview.make_new_doc = function () { ekka_windows.new_project({}); };
			listview.set_primary_action = function () {
				listview.page.set_primary_action(__("New Project"), function () { ekka_windows.new_project({}); }, "add");
			};
			listview.set_primary_action();
		}
	};

	const watch = function () {
		const route = frappe.get_route() || [];
		if (route[0] !== "List" || !TABS.some(function (t) { return t.doctype === route[1]; })) return;
		let tries = 0;
		const timer = setInterval(function () {
			tries += 1;
			const listview = window.cur_list;
			if (listview && listview.doctype === route[1] && listview.$page && listview.$page.is(":visible")) {
				clearInterval(timer);
				decorate(listview);
			} else if (tries > 60) {
				clearInterval(timer);
			}
		}, 250);
	};

	$(document).on("page-change", watch);
	$(function () { setTimeout(watch, 1200); });
})();
