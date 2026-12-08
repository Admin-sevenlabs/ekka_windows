// Ekka Windows: Analytics (dashboards) and Reports
frappe.provide("ekka_windows");

(function () {
	const API = "ekka_windows.ekka_windows_core.analytics.";
	const PALETTE = [
		"#5fa8ff", "#ff8f66", "#f4b942", "#e0637a", "#31c96b", "#b06ad9", "#4fd1c5", "#8fa3bf",
		"#f7a8d0", "#9ad15c", "#3f6ad8", "#d9a05b", "#7ad3f0", "#c4b7f5", "#ef6f6f", "#6bcf9d",
	];
	const esc = function (value) {
		return frappe.utils.escape_html(value === null || value === undefined ? "" : String(value));
	};
	const number = function (value) {
		return Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
	};
	const money = function (value) {
		return format_currency(value || 0, "INR", 2);
	};
	const short_money = function (value) {
		const v = Number(value || 0);
		const a = Math.abs(v);
		if (a >= 1e7) return "₹ " + (v / 1e7).toFixed(1) + " C";
		if (a >= 1e5) return "₹ " + (v / 1e5).toFixed(1) + " L";
		if (a >= 1e3) return "₹ " + (v / 1e3).toFixed(1) + " K";
		return "₹ " + number(v);
	};
	const show = function (value, measure, compact) {
		if (value === null || value === undefined) return "-";
		if (measure && measure.currency) return compact ? short_money(value) : money(value);
		return number(value);
	};
	const colour_at = function (index, group) {
		return (group && group.colour) || PALETTE[index % PALETTE.length];
	};
	const text_on = function (hex) {
		return ekka_windows.text_colour_for ? ekka_windows.text_colour_for(hex) : "#1f272e";
	};

	// ------------------------------------------------------------ tiles

	const change_html = function (current, previous, objective) {
		if (!previous) return "";
		const pct = ((Number(current || 0) - previous) / Math.abs(previous)) * 100;
		const up = pct >= 0;
		const good = objective === "decrease" ? !up : up;
		return (
			'<span class="ekka-kpi-change ' + (good ? "ekka-good" : "ekka-bad") + '">' +
			(up ? "&#9650; " : "&#9660; ") + Math.abs(pct).toFixed(1) + "%</span>"
		);
	};

	const kpi_tile = function (c) {
		const m = c.measures || [];
		if (!c.groups.length || c.dimensions[0] !== "bucket") {
			return '<div class="ekka-kpi-value">' + show(c.total[0], m[0]) + "</div>";
		}
		const by_key = {};
		c.groups.forEach(function (g) { by_key[g.key] = g.values; });
		const now = by_key[0] || [];
		const before = by_key[1];
		let html =
			'<div class="ekka-kpi-value">' + show(now[0] || 0, m[0], c.viz === "growth_index" && m[0] && m[0].currency && m.length > 1);
		if (m.length > 1) html += ' <span class="ekka-kpi-count">' + show(now[1] || 0, m[1]) + "</span>";
		html += " " + change_html(now[0], before && before[0], c.objective) + "</div>";
		if (c.compare_label) {
			html += '<div class="ekka-kpi-compare">' + esc(c.compare_label) + ": " + show(before ? before[0] : 0, m[0]);
			if (m.length > 1) html += ' <span class="ekka-kpi-count">' + show(before ? before[1] : 0, m[1]) + "</span>";
			html += "</div>";
		}
		return html;
	};

	const scorecard_tile = function (c) {
		const m = (c.measures || [])[0];
		if (!c.groups.length) return empty_html();
		let rows = [];
		let head = "";
		if (c.dimensions[0] === "bucket") {
			const names = [];
			const table = {};
			c.groups.forEach(function (bucket) {
				(bucket.children || []).forEach(function (child) {
					if (!table[child.label]) { table[child.label] = {}; names.push(child.label); }
					table[child.label][bucket.key] = child.values[0];
				});
			});
			names.sort(function (a, b) { return (table[b][0] || 0) - (table[a][0] || 0); });
			const labels = {};
			c.groups.forEach(function (bucket) { labels[bucket.key] = bucket.label; });
			head = "<tr><th></th><th>" + esc(labels[0] || "This Year") + "</th><th>" + esc(labels[1] || "Last Year") + "</th></tr>";
			rows = names.map(function (name, i) {
				return (
					"<tr><td>" + (i + 1) + ". " + esc(name) + "</td><td>" + show(table[name][0] || 0, m) +
					"</td><td>" + show(table[name][1] || 0, m) + "</td></tr>"
				);
			});
		} else {
			const top = Math.max.apply(null, c.groups.map(function (g) { return g.values[0] || 0; })) || 1;
			rows = c.groups.map(function (g, i) {
				const width = c.viz === "scorecard_bar" ? Math.round(((g.values[0] || 0) / top) * 100) : 0;
				return (
					'<tr><td class="ekka-score-name"><span class="ekka-score-bar" style="width:' + width + '%"></span><span>' +
					(i + 1) + ". " + esc(g.label) + "</span></td><td>" + show(g.values[0], m) + "</td></tr>"
				);
			});
		}
		return '<div class="ekka-tile-scroll"><table class="ekka-score">' + head + rows.join("") + "</table></div>";
	};

	const gauge_tile = function (c) {
		const m = (c.measures || [])[0];
		const value = Number(c.total[0] || 0);
		const target = Number(c.target || 0);
		const top = Math.max(value, target) || 1;
		const state = value >= target ? "Exceeded : " + show(value - target, m) : "Remaining : " + show(target - value, m);
		if (c.viz === "bar") {
			const scale = top * 1.2;
			return (
				'<div class="ekka-target-bar"><div class="ekka-target-track"><div class="ekka-target-fill" style="width:' +
				(value / scale) * 100 + '%">' + show(value, m) + '</div><div class="ekka-target-mark" style="left:' +
				(target / scale) * 100 + '%"></div></div><div class="ekka-target-note">Target : ' + show(target, m) +
				" &middot; " + esc(state) + '</div><div class="ekka-axis-title">' + esc(m ? m.label : "") + "</div></div>"
			);
		}
		const angle = function (v) { return Math.PI * (1 - Math.min(v / top, 1)); };
		const point = function (v, radius) {
			return (100 + radius * Math.cos(angle(v))).toFixed(1) + "," + (100 - radius * Math.sin(angle(v))).toFixed(1);
		};
		return (
			'<div class="ekka-gauge"><svg viewBox="0 0 200 120">' +
			'<path d="M 20,100 A 80,80 0 0 1 180,100" fill="none" stroke="#f6c492" stroke-width="26"/>' +
			'<line x1="' + point(target, 64).split(",")[0] + '" y1="' + point(target, 64).split(",")[1] + '" x2="' +
			point(target, 96).split(",")[0] + '" y2="' + point(target, 96).split(",")[1] + '" stroke="#1f272e" stroke-width="1.5"/>' +
			'<polygon points="' + point(value, 58) + ' 97,96 103,104" fill="#444"/>' +
			'<text x="20" y="116" font-size="8" text-anchor="middle">0</text>' +
			'<text x="180" y="116" font-size="8" text-anchor="middle">' + esc(show(top, m, true)) + "</text>" +
			"</svg><div class=\"ekka-target-note\">Target : " + show(target, m) + " &middot; " + esc(state) + "</div></div>"
		);
	};

	const comparator_tile = function (c) {
		const subs = c.sub || [];
		const months = [];
		const labels = {};
		subs.forEach(function (s) {
			(s.groups || []).forEach(function (g) {
				if (months.indexOf(g.key) < 0) months.push(g.key);
				labels[g.key] = g.label;
			});
		});
		months.sort();
		if (!months.length) return empty_html();
		let html = '<div class="ekka-tile-scroll"><table class="ekka-compare"><tr><th></th>';
		months.forEach(function (key) { html += "<th>" + esc(labels[key]) + "</th>"; });
		html += "</tr>";
		subs.forEach(function (s) {
			const by = {};
			(s.groups || []).forEach(function (g) { by[g.key] = g.values[0]; });
			html += "<tr><td>" + esc(s.name) + "</td>";
			months.forEach(function (key) { html += "<td>" + show(by[key] || 0, (s.measures || [])[0]) + "</td>"; });
			html += "</tr>";
		});
		return html + "</table></div>";
	};

	const funnel_rows = function (rows) {
		const top = Math.max.apply(null, rows.map(function (r) { return r.value || 0; })) || 1;
		return (
			'<div class="ekka-funnel ekka-tile-scroll">' +
			rows.map(function (r, i) {
				const colour = r.colour || PALETTE[i % PALETTE.length];
				return (
					'<div class="ekka-funnel-row"><div class="ekka-funnel-bar" style="width:' +
					Math.max(((r.value || 0) / top) * 100, 3) + "%;background:" + colour + ";color:" + text_on(colour) + '">' +
					esc(r.text) + '</div><div class="ekka-funnel-label">' + esc(r.label) + "</div></div>"
				);
			}).join("") +
			"</div>"
		);
	};

	const funnel_tile = function (c) {
		return funnel_rows(
			(c.sub || []).map(function (s) {
				return { label: s.name, value: s.total[0] || 0, text: show(s.total[0] || 0, (s.measures || [])[0]) };
			})
		);
	};

	const round_chart = function (c, donut) {
		const m = (c.measures || [])[0];
		const total = c.groups.reduce(function (sum, g) { return sum + (g.values[0] || 0); }, 0);
		if (!total) return empty_html();
		const radius = donut ? 38 : 25;
		const stroke = donut ? 20 : 50;
		const around = 2 * Math.PI * radius;
		let offset = 0;
		let arcs = "";
		let legend = "";
		c.groups.forEach(function (g, i) {
			const part = (g.values[0] || 0) / total;
			const colour = colour_at(i, g);
			arcs +=
				'<circle r="' + radius + '" cx="50" cy="50" fill="none" stroke="' + colour + '" stroke-width="' + stroke +
				'" stroke-dasharray="' + (part * around).toFixed(3) + " " + around.toFixed(3) + '" stroke-dashoffset="' +
				(-offset * around).toFixed(3) + '"><title>' + esc(g.label) + ": " + esc(show(g.values[0], m)) + "</title></circle>";
			offset += part;
			legend +=
				'<div class="ekka-legend-item"><span class="ekka-dot" style="background:' + colour + '"></span>' +
				esc(g.label) + " <b>" + show(g.values[0], m, true) + "</b> (" + (part * 100).toFixed(2) + " %)</div>";
		});
		return (
			'<div class="ekka-round"><svg viewBox="0 0 100 100"><g transform="rotate(-90 50 50)">' + arcs +
			'</g></svg><div class="ekka-legend ekka-tile-scroll">' + legend + "</div></div>"
		);
	};

	// columns: [{label, parts: [{value, colour, name}]}]
	const column_chart = function (columns, measure, legend, line) {
		const top = Math.max.apply(null, columns.map(function (col) {
			return col.parts.reduce(function (sum, p) { return sum + (p.value || 0); }, 0);
		})) || 1;
		let html = '<div class="ekka-columns-wrap ekka-tile-scroll"><div class="ekka-columns' + (line ? " ekka-line" : "") + '">';
		columns.forEach(function (col) {
			const sum = col.parts.reduce(function (total, p) { return total + (p.value || 0); }, 0);
			html += '<div class="ekka-column" title="' + esc(col.label) + ": " + esc(show(sum, measure)) + '">';
			html += '<div class="ekka-column-value">' + show(sum, measure, true) + "</div>";
			html += '<div class="ekka-column-stack" style="height:' + (sum / top) * 100 + '%">';
			col.parts.forEach(function (p) {
				html +=
					'<div style="flex:' + (p.value || 0) + " 0 0;background:" + p.colour + '" title="' +
					esc((p.name ? p.name + ": " : "") + show(p.value, measure)) + '"></div>';
			});
			html += '</div><div class="ekka-column-label">' + esc(col.label) + "</div></div>";
		});
		html += "</div></div>";
		if (legend && legend.length) html += legend_html(legend);
		return html;
	};

	const legend_html = function (items) {
		return (
			'<div class="ekka-legend-row">' +
			items.map(function (item) {
				return '<span class="ekka-legend-item"><span class="ekka-dot" style="background:' + item.colour + '"></span>' + esc(item.label) + "</span>";
			}).join("") +
			"</div>"
		);
	};

	// rows: [{label, parts: [{value, colour, name}]}]
	const bar_chart = function (rows, measure, legend) {
		const top = Math.max.apply(null, rows.map(function (row) {
			return row.parts.reduce(function (sum, p) { return sum + (p.value || 0); }, 0);
		})) || 1;
		let html = '<div class="ekka-bars ekka-tile-scroll">';
		rows.forEach(function (row) {
			const sum = row.parts.reduce(function (total, p) { return total + (p.value || 0); }, 0);
			html += '<div class="ekka-bar-row"><div class="ekka-bar-label" title="' + esc(row.label) + '">' + esc(row.label) + '</div><div class="ekka-bar-track">';
			html += '<div class="ekka-bar-stack" style="width:' + (sum / top) * 100 + '%">';
			row.parts.forEach(function (p) {
				html +=
					'<div style="flex:' + (p.value || 0) + " 0 0;background:" + p.colour + '" title="' +
					esc((p.name ? p.name + ": " : "") + show(p.value, measure)) + '"></div>';
			});
			html += '</div><span class="ekka-bar-value">' + show(sum, measure, true) + "</span></div></div>";
		});
		html += "</div>";
		if (legend && legend.length) html += legend_html(legend);
		return html;
	};

	const stacked_parts = function (c) {
		// colours follow the second grouping, shared by every bar
		const names = [];
		const labels = {};
		c.groups.forEach(function (g) {
			(g.children || []).forEach(function (child) {
				if (names.indexOf(child.key) < 0) names.push(child.key);
				labels[child.key] = child.label;
			});
		});
		names.sort();
		const colours = {};
		names.forEach(function (key, i) { colours[key] = PALETTE[i % PALETTE.length]; });
		const rows = c.groups.map(function (g) {
			return {
				label: g.label,
				parts: (g.children || []).map(function (child) {
					return { value: child.values[0], colour: colours[child.key], name: child.label };
				}),
			};
		});
		const legend = names.map(function (key) { return { label: labels[key], colour: colours[key] }; });
		return { rows: rows, legend: legend };
	};

	const single_parts = function (c, one_colour) {
		return c.groups.map(function (g, i) {
			return { label: g.label, parts: [{ value: g.values[0], colour: one_colour || colour_at(i, g) }] };
		});
	};

	// a simple treemap: split the list in two halves of similar weight, turn by turn
	const treemap_boxes = function (items, measure, horizontal) {
		if (!items.length) return "";
		if (items.length === 1) {
			const item = items[0];
			if (item.children && item.children.length) {
				return (
					'<div class="ekka-tree-group"><div class="ekka-tree-head" style="background:' + item.colour + ";color:" +
					text_on(item.colour) + '">' + esc(item.label) + '</div><div class="ekka-tree-body">' +
					treemap_boxes(item.children, measure, true) + "</div></div>"
				);
			}
			return (
				'<div class="ekka-tree-box" style="background:' + item.colour + ";color:" + text_on(item.colour) + '" title="' +
				esc(item.label + ": " + show(item.value, measure)) + '"><span>' + esc(item.label) + "<br>" +
				show(item.value, measure, true) + "</span></div>"
			);
		}
		const total = items.reduce(function (sum, item) { return sum + item.value; }, 0) || 1;
		let running = 0;
		let cut = 1;
		for (let i = 0; i < items.length - 1; i++) {
			running += items[i].value;
			cut = i + 1;
			if (running >= total / 2) break;
		}
		const first = items.slice(0, cut);
		const second = items.slice(cut);
		const first_weight = first.reduce(function (sum, item) { return sum + item.value; }, 0);
		return (
			'<div class="ekka-tree-split" style="flex-direction:' + (horizontal ? "row" : "column") + '">' +
			'<div style="flex:' + first_weight + ' 0 0">' + treemap_boxes(first, measure, !horizontal) + "</div>" +
			'<div style="flex:' + (total - first_weight) + ' 0 0">' + treemap_boxes(second, measure, !horizontal) + "</div></div>"
		);
	};

	const treemap_tile = function (c) {
		const m = (c.measures || [])[0];
		if (!c.groups.length) return empty_html();
		const lighten = function (hex) { return hex + "cc"; };
		const items = c.groups
			.map(function (g, i) {
				const colour = colour_at(i, g);
				return {
					label: g.label,
					value: g.values[0] || 0,
					colour: colour,
					children: (g.children || [])
						.map(function (child) { return { label: child.label, value: child.values[0] || 0, colour: lighten(colour) }; })
						.filter(function (child) { return child.value > 0; })
						.sort(function (a, b) { return b.value - a.value; }),
				};
			})
			.filter(function (item) { return item.value > 0; })
			.sort(function (a, b) { return b.value - a.value; });
		return '<div class="ekka-tree">' + treemap_boxes(items, m, true) + "</div>";
	};

	const butterfly_tile = function (c) {
		const m = (c.measures || [])[0];
		if (!c.groups.length) return empty_html();
		let top = 1;
		c.groups.forEach(function (g) {
			(g.children || []).forEach(function (child) { top = Math.max(top, child.values[0] || 0); });
		});
		let names = ["This Month", "Previous Month"];
		let html = '<div class="ekka-butterfly ekka-tile-scroll">';
		c.groups.forEach(function (g) {
			const by = {};
			(g.children || []).forEach(function (child) { by[child.key] = child; });
			if (by[0]) names[0] = by[0].label;
			if (by[1]) names[1] = by[1].label;
			const left = by[0] ? by[0].values[0] || 0 : 0;
			const right = by[1] ? by[1].values[0] || 0 : 0;
			html +=
				'<div class="ekka-butterfly-label">' + esc(g.label) + '</div><div class="ekka-butterfly-row">' +
				'<div class="ekka-butterfly-side ekka-left"><span>' + show(left, m, true) + '</span><div style="width:' +
				(left / top) * 100 + '%;background:#f4b942"></div></div>' +
				'<div class="ekka-butterfly-side"><div style="width:' + (right / top) * 100 +
				'%;background:#c765b8"></div><span>' + show(right, m, true) + "</span></div></div>";
		});
		html += "</div>" + legend_html([{ label: names[0], colour: "#f4b942" }, { label: names[1], colour: "#c765b8" }]);
		return html;
	};

	const empty_html = function () {
		return '<div class="ekka-tile-empty">No data available</div>';
	};

	const tile_body = function (c) {
		if (c.type === "comparator") return comparator_tile(c);
		if (c.type === "funnel") return funnel_tile(c);
		if (c.type === "target_meter") return gauge_tile(c);
		if (c.type === "kpi") {
			if (c.viz === "scorecard" || c.viz === "scorecard_bar") return scorecard_tile(c);
			return kpi_tile(c);
		}
		if (!c.groups || !c.groups.length) return empty_html();
		const m = (c.measures || [])[0];
		const two_levels = c.groups.some(function (g) { return g.children && g.children.length; });
		switch (c.viz) {
			case "donut":
				return round_chart(c, true);
			case "pie":
				return round_chart(c, false);
			case "funnel":
				return funnel_rows(c.groups.map(function (g, i) {
					return { label: g.label, value: g.values[0] || 0, text: show(g.values[0], m), colour: colour_at(i, g) };
				}));
			case "treemap":
				return treemap_tile(c);
			case "butterfly":
				return butterfly_tile(c);
			case "bar":
				return bar_chart(single_parts(c, "#5fa8ff"), m);
			case "bar_stacked": {
				const stacked = stacked_parts(c);
				return bar_chart(stacked.rows, m, stacked.legend);
			}
			case "column_stacked": {
				const stacked = stacked_parts(c);
				return column_chart(stacked.rows, m, stacked.legend);
			}
			case "spline":
				return column_chart(single_parts(c, "#5fa8ff"), m, null, true);
			default:
				if (two_levels) {
					const stacked = stacked_parts(c);
					return column_chart(stacked.rows, m, stacked.legend);
				}
				return column_chart(single_parts(c, c.dimensions[0] === "stage" ? null : "#ff8f66"), m);
		}
	};

	const tile_html = function (c) {
		const grid = c.grid || {};
		const small = c.type === "kpi" && c.viz !== "scorecard" && c.viz !== "scorecard_bar";
		const style =
			grid.width !== undefined
				? "grid-column:" + (grid.x + 1) + " / span " + grid.width + ";grid-row:" + (grid.y + 1) + " / span " + grid.height
				: "";
		return (
			'<div class="ekka-tile' + (small ? " ekka-tile-kpi" : "") + '" style="' + style + '"><div class="ekka-tile-title" title="' +
			esc(c.name) + '">' + esc(c.name) + '</div><div class="ekka-tile-body">' + tile_body(c) + "</div></div>"
		);
	};

	ekka_windows.render_analytics = function (page) {
		const $main = $(page.main || page.body).empty();
		const $toolbar = $('<div class="ekka-an-toolbar"></div>').appendTo($main);
		const $select = $('<select class="form-control input-sm ekka-an-select"></select>').appendTo($toolbar);
		$('<span class="ekka-an-scope">All Users</span>').appendTo($toolbar);
		const $refreshed = $('<span class="ekka-an-refreshed"></span>').appendTo($toolbar);
		const $refresh = $('<button class="btn btn-default btn-sm">Refresh</button>').appendTo($toolbar);
		const $grid = $('<div class="ekka-an-grid"></div>').appendTo($main);

		const load = function () {
			const name = $select.val();
			if (!name) return;
			localStorage.setItem("ekka_dashboard", name);
			$grid.html('<div class="ekka-tile-empty">Loading…</div>');
			frappe.call({ method: API + "run_dashboard", args: { name: name } }).then(function (r) {
				const data = r.message || { components: [] };
				$grid.html(data.components.map(tile_html).join(""));
				$refreshed.text("Updated " + frappe.datetime.str_to_user(data.refreshed));
			});
		};

		frappe.call({ method: API + "get_dashboards" }).then(function (r) {
			const saved = localStorage.getItem("ekka_dashboard");
			(r.message || []).forEach(function (d) {
				$("<option></option>").val(d.name).text(d.name).appendTo($select);
			});
			if (saved && $select.find("option").filter(function () { return this.value === saved; }).length) $select.val(saved);
			load();
		});
		$select.on("change", load);
		$refresh.on("click", load);
	};

	// ------------------------------------------------------------ reports

	const PAGE_SIZE = 100;

	const cell = function (value, column) {
		if (value === null || value === undefined || value === "") return "-";
		// an amount that was never filled in is stored as zero; show it blank, as a dash
		if (column.type === "currency") return value ? esc(money(value)) : "-";
		if (column.type === "datetime") return esc(frappe.datetime.str_to_user(value));
		return esc(value);
	};

	const csv_download = function (report, rows) {
		const quote = function (value) {
			const text = value === null || value === undefined ? "" : String(value);
			return '"' + text.replace(/"/g, '""') + '"';
		};
		const lines = [];
		const head = report.columns.map(function (col) { return quote(col.label); });
		if (report.group_label) head.unshift(quote(report.group_label));
		lines.push(head.join(","));
		rows.forEach(function (row) {
			const values = row.values.map(quote);
			if (report.group_label) values.unshift(quote(row.group));
			lines.push(values.join(","));
		});
		const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
		const link = document.createElement("a");
		link.href = URL.createObjectURL(blob);
		link.download = report.name + ".csv";
		document.body.appendChild(link);
		link.click();
		link.remove();
	};

	const show_report = function (page, $main, name) {
		$main.html('<div class="ekka-tile-empty">Loading…</div>');
		frappe.call({ method: API + "run_report", args: { name: name } }).then(function (r) {
			const report = r.message;
			const state = { search: "", page: 0 };
			$main.empty();
			const $head = $('<div class="ekka-rep-head"></div>').appendTo($main);
			$('<button class="btn btn-default btn-sm">&larr; ' + __("All Reports") + "</button>")
				.appendTo($head)
				.on("click", function () { frappe.set_route("ekka-reports"); });
			$('<span class="ekka-rep-title"></span>').text(report.name).appendTo($head);
			const $count = $('<span class="ekka-rep-count"></span>').appendTo($head);
			const $search = $('<input class="form-control input-sm ekka-rep-search" placeholder="Search in report">').appendTo($head);
			const $export = $('<button class="btn btn-default btn-sm">Export</button>').appendTo($head);
			if (report.description) $('<div class="ekka-rep-desc"></div>').text(report.description).appendTo($main);
			const $table = $('<div class="ekka-rep-table"></div>').appendTo($main);
			const $pager = $('<div class="ekka-rep-pager"></div>').appendTo($main);

			const filtered = function () {
				const needle = state.search.toLowerCase();
				if (!needle) return report.rows;
				return report.rows.filter(function (row) {
					return (row.group || "").toLowerCase().indexOf(needle) >= 0 ||
						row.values.some(function (v) { return v !== null && String(v).toLowerCase().indexOf(needle) >= 0; });
				});
			};

			const draw = function () {
				const rows = filtered();
				const pages = Math.max(Math.ceil(rows.length / PAGE_SIZE), 1);
				state.page = Math.min(state.page, pages - 1);
				const visible = rows.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE);
				$count.html("Total Records : <b>" + rows.length + "</b>");

				const group_stats = {};
				if (report.group_label) {
					rows.forEach(function (row) {
						const stat = (group_stats[row.group] = group_stats[row.group] || { count: 0, sums: {} });
						stat.count += 1;
						report.sum_columns.forEach(function (index) {
							stat.sums[index] = (stat.sums[index] || 0) + (row.values[index] || 0);
						});
					});
				}

				let html = "<table><thead><tr>";
				report.columns.forEach(function (col) {
					html += '<th class="' + (col.type === "currency" ? "ekka-num" : "") + '">' + esc(col.label) + "</th>";
				});
				html += "</tr></thead><tbody>";
				let last_group = null;
				visible.forEach(function (row) {
					if (report.group_label && row.group !== last_group) {
						last_group = row.group;
						const stat = group_stats[row.group];
						let extra = "";
						report.sum_columns.forEach(function (index) {
							extra += " &middot; Sum of " + esc(report.columns[index].label) + ": <b>" + esc(money(stat.sums[index])) + "</b>";
						});
						html +=
							'<tr class="ekka-rep-group"><td colspan="' + report.columns.length + '">' + esc(report.group_label) + ": <b>" +
							esc(row.group) + "</b> (" + stat.count + ")" + extra + "</td></tr>";
					}
					html += "<tr>";
					report.columns.forEach(function (col, index) {
						const value = cell(row.values[index], col);
						const inner = col.link
							? '<a href="/desk/' + frappe.router.slug(report.doctype) + "/" + encodeURIComponent(row.name) + '">' + value + "</a>"
							: value;
						html += '<td class="' + (col.type === "currency" ? "ekka-num" : "") + '">' + inner + "</td>";
					});
					html += "</tr>";
				});
				if (!visible.length) html += '<tr><td colspan="' + report.columns.length + '" class="ekka-tile-empty">No records</td></tr>';
				if (report.sum_columns.length && rows.length) {
					html += '<tr class="ekka-rep-total">';
					report.columns.forEach(function (col, index) {
						if (report.sum_columns.indexOf(index) >= 0) {
							const sum = rows.reduce(function (total, row) { return total + (row.values[index] || 0); }, 0);
							html += '<td class="ekka-num">' + esc(money(sum)) + "</td>";
						} else {
							html += "<td>" + (index === 0 ? "Grand Total" : "") + "</td>";
						}
					});
					html += "</tr>";
				}
				html += "</tbody></table>";
				$table.html(html);

				$pager.empty();
				if (pages > 1) {
					$('<button class="btn btn-default btn-xs">&lsaquo; Previous</button>')
						.prop("disabled", state.page === 0).appendTo($pager)
						.on("click", function () { state.page -= 1; draw(); });
					$("<span></span>").text(" " + (state.page * PAGE_SIZE + 1) + " - " + (state.page * PAGE_SIZE + visible.length) + " of " + rows.length + " ").appendTo($pager);
					$('<button class="btn btn-default btn-xs">Next &rsaquo;</button>')
						.prop("disabled", state.page >= pages - 1).appendTo($pager)
						.on("click", function () { state.page += 1; draw(); });
				}
			};

			$search.on("input", function () { state.search = this.value; state.page = 0; draw(); });
			$export.on("click", function () { csv_download(report, filtered()); });
			draw();
		});
	};

	const show_report_list = function (page, $main) {
		$main.html('<div class="ekka-tile-empty">Loading…</div>');
		frappe.call({ method: API + "get_reports" }).then(function (r) {
			const reports = r.message || [];
			const state = { folder: "", search: "" };
			$main.empty();
			const $head = $('<div class="ekka-rep-head"></div>').appendTo($main);
			const $folder = $('<select class="form-control input-sm ekka-an-select"><option value="">All Reports</option></select>').appendTo($head);
			const folders = [];
			reports.forEach(function (report) { if (report.folder && folders.indexOf(report.folder) < 0) folders.push(report.folder); });
			folders.sort().forEach(function (folder) { $("<option></option>").val(folder).text(folder).appendTo($folder); });
			const $search = $('<input class="form-control input-sm ekka-rep-search" placeholder="Search All Reports">').appendTo($head);
			const $table = $('<div class="ekka-rep-table"></div>').appendTo($main);

			const draw = function () {
				const needle = state.search.toLowerCase();
				const rows = reports.filter(function (report) {
					return (!state.folder || report.folder === state.folder) && (!needle || report.name.toLowerCase().indexOf(needle) >= 0);
				});
				let html = "<table><thead><tr><th>Report Name</th><th>Description</th><th>Folder</th></tr></thead><tbody>";
				rows.forEach(function (report) {
					html +=
						'<tr><td><a href="#" class="ekka-rep-open" data-name="' + esc(report.name) + '">' + esc(report.name) +
						"</a></td><td>" + (report.description ? esc(report.description) : "-") + "</td><td>" + esc(report.folder) + "</td></tr>";
				});
				if (!rows.length) html += '<tr><td colspan="3" class="ekka-tile-empty">No reports</td></tr>';
				$table.html(html + "</tbody></table>");
			};
			$table.on("click", ".ekka-rep-open", function (e) {
				e.preventDefault();
				frappe.set_route("ekka-reports", $(this).attr("data-name"));
			});
			$folder.on("change", function () { state.folder = this.value; draw(); });
			$search.on("input", function () { state.search = this.value; draw(); });
			draw();
		});
	};

	ekka_windows.show_report_route = function (page) {
		const $main = $(page.main || page.body);
		const route = frappe.get_route() || [];
		const name = route.length > 1 ? decodeURIComponent(route.slice(1).join("/")) : "";
		if (name) show_report(page, $main, name);
		else show_report_list(page, $main);
	};

	ekka_windows.render_reports = function (page) {
		ekka_windows.show_report_route(page);
	};
})();
