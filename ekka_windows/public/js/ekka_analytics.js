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
	// marks a figure as clickable: the records behind it open on a click
	const dd = function (path, sub) {
		return ' data-ekka-path="' + esc(JSON.stringify(path || [])) + '"' + (sub === undefined ? "" : ' data-ekka-sub="' + sub + '"');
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
			return '<div class="ekka-kpi-value"' + dd([]) + ">" + show(c.total[0], m[0]) + "</div>";
		}
		const by_key = {};
		c.groups.forEach(function (g) { by_key[g.key] = g.values; });
		const now = by_key[0] || [];
		const before = by_key[1];
		let html =
			'<div class="ekka-kpi-value"' + dd([0]) + ">" + show(now[0] || 0, m[0], c.viz === "growth_index" && m[0] && m[0].currency && m.length > 1);
		if (m.length > 1) html += ' <span class="ekka-kpi-count">' + show(now[1] || 0, m[1]) + "</span>";
		html += " " + change_html(now[0], before && before[0], c.objective) + "</div>";
		if (c.compare_label) {
			html += '<div class="ekka-kpi-compare"' + dd([1]) + ">" + esc(c.compare_label) + ": " + show(before ? before[0] : 0, m[0]);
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
			const keys = {};
			c.groups.forEach(function (bucket) {
				(bucket.children || []).forEach(function (child) {
					keys[child.label] = child.key;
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
					"<tr><td>" + (i + 1) + ". " + esc(name) + "</td><td" + dd([0, keys[name]]) + ">" + show(table[name][0] || 0, m) +
					"</td><td" + dd([1, keys[name]]) + ">" + show(table[name][1] || 0, m) + "</td></tr>"
				);
			});
		} else {
			const top = Math.max.apply(null, c.groups.map(function (g) { return g.values[0] || 0; })) || 1;
			rows = c.groups.map(function (g, i) {
				const width = c.viz === "scorecard_bar" ? Math.round(((g.values[0] || 0) / top) * 100) : 0;
				return (
					"<tr" + dd([g.key]) + '><td class="ekka-score-name"><span class="ekka-score-bar" style="width:' + width + '%"></span><span>' +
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
				'<div class="ekka-target-bar"' + dd([]) + '><div class="ekka-target-track"><div class="ekka-target-fill" style="width:' +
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
			'<div class="ekka-gauge"' + dd([]) + '><svg viewBox="0 0 200 120">' +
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
		subs.forEach(function (s, sub_index) {
			const by = {};
			(s.groups || []).forEach(function (g) { by[g.key] = g.values[0]; });
			html += "<tr><td>" + esc(s.name) + "</td>";
			months.forEach(function (key) { html += "<td" + dd([key], sub_index) + ">" + show(by[key] || 0, (s.measures || [])[0]) + "</td>"; });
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
					'<div class="ekka-funnel-row"' + (r.attr || "") + '><div class="ekka-funnel-bar" style="width:' +
					Math.max(((r.value || 0) / top) * 100, 3) + "%;background:" + colour + ";color:" + text_on(colour) + '">' +
					esc(r.text) + '</div><div class="ekka-funnel-label">' + esc(r.label) + "</div></div>"
				);
			}).join("") +
			"</div>"
		);
	};

	const funnel_tile = function (c) {
		return funnel_rows(
			(c.sub || []).map(function (s, sub_index) {
				return { label: s.name, value: s.total[0] || 0, text: show(s.total[0] || 0, (s.measures || [])[0]), attr: dd([], sub_index) };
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
				(-offset * around).toFixed(3) + '"' + dd([g.key]) + "><title>" + esc(g.label) + ": " + esc(show(g.values[0], m)) + "</title></circle>";
			offset += part;
			legend +=
				'<div class="ekka-legend-item"' + dd([g.key]) + '><span class="ekka-dot" style="background:' + colour + '"></span>' +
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
					"<div" + (p.path ? dd(p.path) : "") + ' style="flex:' + (p.value || 0) + " 0 0;background:" + p.colour + '" title="' +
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
					"<div" + (p.path ? dd(p.path) : "") + ' style="flex:' + (p.value || 0) + " 0 0;background:" + p.colour + '" title="' +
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
					return { value: child.values[0], colour: colours[child.key], name: child.label, path: [g.key, child.key] };
				}),
			};
		});
		const legend = names.map(function (key) { return { label: labels[key], colour: colours[key] }; });
		return { rows: rows, legend: legend };
	};

	const single_parts = function (c, one_colour) {
		return c.groups.map(function (g, i) {
			return { label: g.label, parts: [{ value: g.values[0], colour: one_colour || colour_at(i, g), path: [g.key] }] };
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
				'<div class="ekka-tree-box"' + dd(item.path) + ' style="background:' + item.colour + ";color:" + text_on(item.colour) + '" title="' +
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
					path: [g.key],
					children: (g.children || [])
						.map(function (child) { return { label: child.label, value: child.values[0] || 0, colour: lighten(colour), path: [g.key, child.key] }; })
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
				'<div class="ekka-butterfly-side ekka-left"' + dd([g.key, 0]) + "><span>" + show(left, m, true) + '</span><div style="width:' +
				(left / top) * 100 + '%;background:#f4b942"></div></div>' +
				'<div class="ekka-butterfly-side"' + dd([g.key, 1]) + '><div style="width:' + (right / top) * 100 +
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
					return { label: g.label, value: g.values[0] || 0, text: show(g.values[0], m), colour: colour_at(i, g), attr: dd([g.key]) };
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
		const ident =
			' data-ekka-key="' + esc(c.key || c.id || "f" + c.index) + '"' +
			(c.custom ? ' data-ekka-id="' + esc(c.id) + '"' : ' data-ekka-index="' + c.index + '" data-ekka-source="' + esc(c.source || "") + '"');
		const menu =
			'<span class="ekka-tile-menu">' + (c.favourite ? '<span class="ekka-tile-star" title="Favourite">&#9733;</span>' : "") +
			'<a href="#" class="ekka-tile-more" title="More">&#8942;</a></span>';
		return (
			'<div class="ekka-tile' + (small ? " ekka-tile-kpi" : "") + '"' + ident + ' style="' + style + '"><div class="ekka-tile-title" title="' +
			esc(c.name) + '">' + esc(c.name) + menu + '</div><div class="ekka-tile-body">' + tile_body(c) + "</div></div>"
		);
	};

	// ------------------------------------------------------------ builder helpers

	const BUILDER = "ekka_windows.ekka_windows_core.analytics_builder.";
	let builder_options = null;
	const with_options = function (then) {
		if (builder_options) return then(builder_options);
		frappe.call({ method: BUILDER + "get_builder_options" }).then(function (r) {
			builder_options = r.message;
			then(builder_options);
		});
	};
	const module_fields = function (options, label) {
		const found = options.modules.filter(function (m) { return m.label === label; })[0];
		return found ? found.fields : [];
	};

	const criteria_html = function (criteria) {
		return criteria.map(function (line, i) {
			return (
				'<span class="ekka-crit">' + (i + 1) + "&nbsp; " + esc(line[0]) + ' <span class="ekka-crit-op">' +
				esc(String(line[1]).toUpperCase()) + "</span> " + esc(line[2] === null || line[2] === undefined ? "" : line[2]) + "</span>"
			);
		}).join("");
	};

	// rows of "field, comparison, value"
	const filter_editor = function ($wrap, fields, options, initial) {
		const by = {};
		fields.forEach(function (f) { by[f.name] = f; });
		$wrap.html('<div class="ekka-filter-rows"></div><a href="#" class="ekka-filter-add">+ Criteria filter</a>');
		const $rows = $wrap.find(".ekka-filter-rows");
		const ops_for = function (type) {
			if (type === "date" || type === "datetime") return ["period", "eq", "ge", "le", "empty", "not_empty"];
			if (type === "currency" || type === "number") return ["eq", "ne", "gt", "lt", "ge", "le", "empty", "not_empty"];
			if (type === "check") return ["eq"];
			return ["eq", "ne", "in", "contains", "not_contains", "empty", "not_empty"];
		};
		const add = function (rule) {
			if (!fields.length) return;
			const $row = $('<div class="ekka-filter-row"></div>').appendTo($rows);
			const $field = $('<select class="form-control input-sm ekka-f-field"></select>').appendTo($row);
			fields.forEach(function (f) { $("<option></option>").val(f.name).text(f.label).appendTo($field); });
			const $op = $('<select class="form-control input-sm ekka-f-op"></select>').appendTo($row);
			const $value = $('<span class="ekka-f-value"></span>').appendTo($row);
			$('<a href="#" class="ekka-filter-del">&times;</a>').appendTo($row).on("click", function (e) {
				e.preventDefault();
				$row.remove();
			});
			const draw_value = function (value) {
				const f = by[$field.val()];
				const op = $op.val();
				$value.empty();
				if (op === "empty" || op === "not_empty") return;
				let $input;
				if (op === "period") {
					$input = $('<select class="form-control input-sm"></select>');
					options.periods.forEach(function (p) { $("<option></option>").val(p.key).text(p.label).appendTo($input); });
				} else if (f.type === "check") {
					$input = $('<select class="form-control input-sm"><option value="1">Yes</option><option value="0">No</option></select>');
				} else if (op === "in" && f.options) {
					$input = $('<select class="form-control input-sm" multiple size="6"></select>');
					f.options.forEach(function (o) { $("<option></option>").val(o).text(o).appendTo($input); });
					$input.appendTo($value);
					$input.val(Array.isArray(value) ? value : String(value || "").split(";").map(function (v) { return v.trim(); }));
					return;
				} else if (op === "in") {
					$input = $('<input class="form-control input-sm" type="text" placeholder="values separated by ;">');
					$input.appendTo($value);
					$input.val(Array.isArray(value) ? value.join("; ") : value || "");
					return;
				} else if (f.options && (op === "eq" || op === "ne")) {
					$input = $('<select class="form-control input-sm"></select>');
					f.options.forEach(function (o) { $("<option></option>").val(o).text(o).appendTo($input); });
				} else {
					const kind = f.type === "date" || f.type === "datetime" ? "date" : f.type === "currency" || f.type === "number" ? "number" : "text";
					$input = $('<input class="form-control input-sm">').attr("type", kind);
				}
				$input.appendTo($value);
				if (value !== undefined && value !== null) $input.val(String(value));
			};
			const draw_ops = function (op, value) {
				$op.empty();
				ops_for(by[$field.val()].type).forEach(function (key) {
					$("<option></option>").val(key).text(options.operators[key]).appendTo($op);
				});
				if (op) $op.val(op);
				draw_value(value);
			};
			$field.on("change", function () { draw_ops(); });
			$op.on("change", function () { draw_value(); });
			if (rule && by[rule.field]) $field.val(rule.field);
			draw_ops(rule && rule.op, rule && rule.value);
		};
		$wrap.find(".ekka-filter-add").on("click", function (e) {
			e.preventDefault();
			add();
		});
		(initial || []).forEach(add);
		return {
			get: function () {
				return $rows.children().map(function () {
					const $row = $(this);
					const $input = $row.find(".ekka-f-value").children().first();
					return { field: $row.find(".ekka-f-field").val(), op: $row.find(".ekka-f-op").val(), value: $input.length ? $input.val() : null };
				}).get();
			},
		};
	};

	// ------------------------------------------------------------ records behind a figure

	const open_drill = function (args) {
		const dialog = new frappe.ui.Dialog({ title: "Records", size: "extra-large", fields: [{ fieldtype: "HTML", fieldname: "body" }] });
		const $body = dialog.fields_dict.body.$wrapper.addClass("ekka-drill");
		const state = { start: 0 };
		const fetch = function (start, size) {
			return frappe.call({ method: BUILDER + "drill", args: Object.assign({}, args, { start: start, size: size }) });
		};
		const cell_text = function (value, column) {
			if (value === null || value === undefined || value === "") return "-";
			if (column.type === "currency") return value ? money(value) : "-";
			if (column.type === "number") return number(value);
			if (column.type === "datetime" || column.type === "date") return frappe.datetime.str_to_user(value);
			return String(value);
		};
		const draw = function (data) {
			dialog.set_title(data.title || "Records");
			let html = "";
			if (data.criteria && data.criteria.length) {
				html += '<div class="ekka-drill-by"><b>Drilled down by</b><div>' + criteria_html(data.criteria) + "</div></div>";
			}
			html += '<div class="ekka-rep-head"><span class="ekka-rep-count">Total Records <b>' + data.total + "</b></span>";
			html += '<span class="ekka-drill-pager"></span><button class="btn btn-default btn-sm ekka-drill-export">Export</button></div>';
			html += '<div class="ekka-rep-table"><table><thead><tr>';
			data.columns.forEach(function (col) {
				html += '<th class="' + (col.type === "currency" || col.type === "number" ? "ekka-num" : "") + '">' + esc(col.label) + "</th>";
			});
			html += "</tr></thead><tbody>";
			data.rows.forEach(function (row) {
				html += "<tr>";
				data.columns.forEach(function (col, index) {
					const text = esc(cell_text(row.values[index], col));
					const inner = col.link
						? '<a target="_blank" href="/desk/' + frappe.router.slug(data.doctype) + "/" + encodeURIComponent(row.name) + '">' + text + "</a>"
						: text;
					html += '<td class="' + (col.type === "currency" || col.type === "number" ? "ekka-num" : "") + '">' + inner + "</td>";
				});
				html += "</tr>";
			});
			if (!data.rows.length) html += '<tr><td colspan="' + Math.max(data.columns.length, 1) + '" class="ekka-tile-empty">No records</td></tr>';
			html += "</tbody></table></div>";
			$body.html(html);
			const $pager = $body.find(".ekka-drill-pager");
			if (data.total > data.page_size) {
				$('<button class="btn btn-default btn-xs">&lsaquo;</button>').prop("disabled", data.start === 0).appendTo($pager)
					.on("click", function () { load(Math.max(data.start - data.page_size, 0)); });
				$("<span></span>").text(" " + (data.start + 1) + " - " + (data.start + data.rows.length) + " ").appendTo($pager);
				$('<button class="btn btn-default btn-xs">&rsaquo;</button>').prop("disabled", data.start + data.rows.length >= data.total).appendTo($pager)
					.on("click", function () { load(data.start + data.page_size); });
			}
			$body.find(".ekka-drill-export").on("click", function () {
				fetch(0, 5000).then(function (r) {
					const all = r.message;
					csv_download({ name: all.title || "Records", columns: all.columns }, all.rows);
				});
			});
		};
		const load = function (start) {
			state.start = start;
			fetch(start, 100).then(function (r) { draw(r.message); });
		};
		$body.html('<div class="ekka-tile-empty">Loading…</div>');
		dialog.show();
		load(0);
	};

	// ------------------------------------------------------------ add or change a dashboard tile

	const component_builder = function (dashboard, existing, done) {
		with_options(function (options) {
			const kinds = { Chart: "chart", KPI: "kpi", "Target Meter": "target" };
			const kind_label = function (key) {
				return Object.keys(kinds).filter(function (k) { return kinds[k] === key; })[0] || "Chart";
			};
			const chart_labels = { column: "Column chart", bar: "Bar chart", pie: "Pie chart", donut: "Donut chart", funnel: "Funnel chart" };
			let filters = null;
			const dialog = new frappe.ui.Dialog({
				title: existing ? "Edit Component" : "Add Component",
				size: "large",
				fields: [
					{ fieldtype: "Select", fieldname: "kind", label: "Component", options: Object.keys(kinds), default: existing ? kind_label(existing.kind) : "Chart", reqd: 1 },
					{ fieldtype: "Data", fieldname: "name", label: "Component Name", reqd: 1, default: existing ? existing.name : "" },
					{ fieldtype: "Select", fieldname: "module", label: "Module", reqd: 1, options: options.modules.map(function (m) { return m.label; }) },
					{ fieldtype: "Column Break" },
					{ fieldtype: "Select", fieldname: "measure", label: "Measure", reqd: 1, options: ["Record Count"] },
					{ fieldtype: "Select", fieldname: "group", label: "Grouping", depends_on: "eval:doc.kind=='Chart'", options: [] },
					{ fieldtype: "Select", fieldname: "viz", label: "Chart Type", depends_on: "eval:doc.kind=='Chart'",
						options: options.chart_types.map(function (key) { return { value: key, label: chart_labels[key] || key }; }), default: (existing && existing.viz) || "column" },
					{ fieldtype: "Float", fieldname: "target", label: "Target", depends_on: "eval:doc.kind=='Target Meter'", default: existing ? existing.target : null },
					{ fieldtype: "Section Break", label: "Criteria" },
					{ fieldtype: "HTML", fieldname: "filters" },
				],
				primary_action_label: "Save",
				primary_action: function (values) {
					const definition = {
						id: existing ? existing.id : null,
						name: values.name,
						kind: kinds[values.kind],
						module: values.module,
						fn: values.measure === "count" ? "count" : "sum",
						field: values.measure === "count" ? null : values.measure,
						group: values.group,
						viz: values.viz,
						target: values.target,
						filters: filters ? filters.get() : [],
					};
					if (definition.kind === "chart" && !definition.group) {
						frappe.msgprint("Choose a grouping.");
						return;
					}
					frappe.call({ method: BUILDER + "save_component", args: { dashboard: dashboard, definition: JSON.stringify(definition) } }).then(function () {
						dialog.hide();
						done();
					});
				},
			});
			const on_module = function (keep) {
				const fields = module_fields(options, dialog.get_value("module"));
				const sums = fields.filter(function (f) { return f.type === "currency" || f.type === "number"; });
				dialog.set_df_property("measure", "options",
					[{ value: "count", label: "Record Count" }].concat(sums.map(function (f) { return { value: f.name, label: "Sum of " + f.label }; })));
				dialog.set_df_property("group", "options", fields.map(function (f) { return { value: f.name, label: f.label }; }));
				dialog.set_value("measure", keep && keep.fn === "sum" ? keep.field : "count");
				dialog.set_value("group", keep ? keep.group : "");
				filters = filter_editor(dialog.fields_dict.filters.$wrapper, fields, options, keep ? keep.filters : []);
			};
			dialog.fields_dict.module.df.onchange = function () { on_module(null); };
			dialog.show();
			dialog.set_value("module", existing ? existing.module : options.modules[0].label).then(function () { on_module(existing); });
		});
	};

	// ------------------------------------------------------------ create or change a report

	const report_builder = function (existing, view_id, done) {
		with_options(function (options) {
			let filters = null;
			const dialog = new frappe.ui.Dialog({
				title: existing ? "Edit Report" : "Create New Report",
				size: "large",
				fields: [
					{ fieldtype: "Select", fieldname: "module", label: "Primary Module", reqd: 1, options: options.modules.map(function (m) { return m.label; }) },
					{ fieldtype: "Data", fieldname: "name", label: "Report Name", reqd: 1, default: existing ? existing.name : "" },
					{ fieldtype: "Column Break" },
					{ fieldtype: "Data", fieldname: "folder", label: "Folder", default: existing ? existing.folder : "" },
					{ fieldtype: "Data", fieldname: "description", label: "Description", default: existing ? existing.description : "" },
					{ fieldtype: "Section Break", label: "Columns" },
					{ fieldtype: "HTML", fieldname: "columns" },
					{ fieldtype: "Section Break", label: "Grouping and totals" },
					{ fieldtype: "Select", fieldname: "group", label: "Group By (summary report)", options: [] },
					{ fieldtype: "Check", fieldname: "totals", label: "Total the amount and number columns", default: existing ? (existing.totals && existing.totals.length ? 1 : 0) : 1 },
					{ fieldtype: "Column Break" },
					{ fieldtype: "Select", fieldname: "sort", label: "Sort By", options: [] },
					{ fieldtype: "Check", fieldname: "sort_desc", label: "Descending", default: existing ? existing.sort_desc : 0 },
					{ fieldtype: "Section Break", label: "Filters" },
					{ fieldtype: "HTML", fieldname: "filters" },
				],
				primary_action_label: "Save",
				primary_action: function (values) {
					const fields = module_fields(options, values.module);
					const ticked = dialog.fields_dict.columns.$wrapper.find("input:checked").map(function () { return this.value; }).get();
					// columns already in the report keep their place; new ones follow
					const before = existing && existing.module === values.module ? (existing.columns || []).filter(function (c) { return ticked.indexOf(c) >= 0; }) : [];
					const columns = before.concat(ticked.filter(function (c) { return before.indexOf(c) < 0; }));
					const definition = {
						standard: existing && existing.standard && existing.name === values.name ? 1 : 0,
						name: values.name,
						description: values.description,
						folder: values.folder,
						module: values.module,
						columns: columns,
						group: values.group || null,
						totals: values.totals
							? columns.filter(function (name) {
								const f = fields.filter(function (x) { return x.name === name; })[0];
								return f && (f.type === "currency" || f.type === "number");
							})
							: [],
						sort: values.sort || null,
						sort_desc: values.sort_desc ? 1 : 0,
						filters: filters ? filters.get() : [],
					};
					frappe.call({ method: BUILDER + "save_report", args: { definition: JSON.stringify(definition), view_id: view_id || null } }).then(function (r) {
						dialog.hide();
						done(r.message);
					});
				},
			});
			const on_module = function (keep) {
				const fields = module_fields(options, dialog.get_value("module"));
				const chosen = keep ? keep.columns : ["__title"];
				dialog.fields_dict.columns.$wrapper.html(
					'<div class="ekka-col-pick">' +
					fields.map(function (f) {
						return (
							'<label><input type="checkbox" value="' + esc(f.name) + '"' + (chosen.indexOf(f.name) >= 0 ? " checked" : "") + "> " + esc(f.label) + "</label>"
						);
					}).join("") +
					"</div>"
				);
				const choices = [{ value: "", label: "" }].concat(fields.map(function (f) { return { value: f.name, label: f.label }; }));
				dialog.set_df_property("group", "options", choices);
				dialog.set_df_property("sort", "options", choices);
				dialog.set_value("group", keep && keep.group ? keep.group : "");
				dialog.set_value("sort", keep && keep.sort ? keep.sort : "");
				filters = filter_editor(dialog.fields_dict.filters.$wrapper, fields, options, keep ? keep.filters : []);
			};
			dialog.fields_dict.module.df.onchange = function () { on_module(null); };
			dialog.show();
			dialog.set_value("module", existing ? existing.module : options.modules[0].label).then(function () { on_module(existing); });
		});
	};

	// ------------------------------------------------------------ analytics page

	// a small menu that opens under a button
	const popup = function ($anchor, build) {
		$(".ekka-pop").remove();
		$(document).off("mousedown.ekkapop");
		const $pop = $('<div class="ekka-pop"></div>').appendTo(document.fullscreenElement || document.body);
		const close = function () {
			$pop.remove();
			$(document).off("mousedown.ekkapop");
		};
		build($pop, close);
		const box = $anchor[0].getBoundingClientRect();
		const width = $pop.outerWidth();
		let left = box.left;
		if (left + width > window.innerWidth - 8) left = Math.max(8, box.right - width);
		$pop.css({ top: box.bottom + 4, left: left });
		setTimeout(function () {
			$(document).on("mousedown.ekkapop", function (e) {
				if (!$(e.target).closest(".ekka-pop").length) close();
			});
		}, 0);
		return $pop;
	};
	const menu = function ($anchor, items) {
		popup($anchor, function ($pop, close) {
			items.forEach(function (item) {
				$('<a href="#" class="ekka-pop-item"></a>').text(item.label).appendTo($pop).on("click", function (e) {
					e.preventDefault();
					close();
					item.run();
				});
			});
		});
	};
	const csv_cell = function (value) {
		const text = value === null || value === undefined ? "" : String(value);
		return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
	};

	ekka_windows.render_analytics = function (page) {
		const $main = $(page.main || page.body).empty();
		const $toolbar = $('<div class="ekka-an-toolbar"></div>').appendTo($main);
		const $picker = $('<button class="btn btn-default btn-sm ekka-an-picker"></button>').appendTo($toolbar);
		const $owner = $('<button class="btn btn-default btn-sm ekka-an-scope"></button>').appendTo($toolbar);
		const $details = $('<button class="btn btn-default btn-sm" title="Dashboard Details">&#9998;</button>').appendTo($toolbar);
		const $refreshed = $('<span class="ekka-an-refreshed"></span>').appendTo($toolbar);
		const $refresh = $('<button class="btn btn-default btn-sm">Refresh</button>').appendTo($toolbar);
		const $add = $('<button class="btn btn-default btn-sm">Add Component</button>').appendTo($toolbar);
		const $create = $('<button class="btn btn-primary btn-sm">Create Dashboard</button>').appendTo($toolbar);
		const $more = $('<button class="btn btn-default btn-sm ekka-an-more" title="More">&#8943;</button>').appendTo($toolbar);
		const $grid = $('<div class="ekka-an-grid"></div>').appendTo($main);
		let current = { components: [] };
		let dashboards = [];
		let name = null;
		let owner = null;
		let owners = null;

		const act = function (action, value, dashboard) {
			return frappe.call({
				method: BUILDER + "dashboard_action",
				type: "POST",
				args: {
					dashboard: dashboard || name,
					action: action,
					value: value === undefined || value === null ? null : typeof value === "object" ? JSON.stringify(value) : value,
				},
			});
		};
		const label_of = function (dashboard) {
			const row = dashboards.filter(function (d) { return d.name === dashboard; })[0];
			return row ? row.label : dashboard;
		};
		const show_names = function () {
			const row = dashboards.filter(function (d) { return d.name === name; })[0];
			$picker.html((row && row.favourite ? "&#9733; " : "") + esc(label_of(name) || "Dashboards") + " &#9662;");
			$owner.html(esc(owner || "All Users") + " &#9662;");
		};

		const load = function () {
			if (!name) return;
			localStorage.setItem("ekka_dashboard", name);
			show_names();
			$grid.html('<div class="ekka-tile-empty">Loading…</div>');
			frappe.call({ method: API + "run_dashboard", args: { name: name, owner: owner || "" } }).then(function (r) {
				current = r.message || { components: [] };
				$grid.html(
					current.components.length
						? current.components.map(tile_html).join("")
						: '<div class="ekka-tile-empty ekka-an-blank">This dashboard has no components yet. Use Add Component.</div>'
				);
				$picker.attr("title", current.description || "");
				$refreshed.text("Updated " + frappe.datetime.str_to_user(current.refreshed));
			});
		};

		const list = function (select_name) {
			return frappe.call({ method: API + "get_dashboards" }).then(function (r) {
				dashboards = r.message || [];
				const open = dashboards.filter(function (d) { return !d.deleted; });
				const wanted = select_name || name || localStorage.getItem("ekka_dashboard");
				name = (open.filter(function (d) { return d.name === wanted; })[0] || open[0] || {}).name || null;
				if (name) load();
				else {
					show_names();
					$grid.html('<div class="ekka-tile-empty ekka-an-blank">No dashboard is open. Use Manage Dashboards to bring one back.</div>');
				}
			});
		};

		// ---- the dashboard picker: search, favourites, Manage Dashboards
		const open_picker = function () {
			popup($picker, function ($pop, close) {
				$pop.addClass("ekka-pop-wide");
				const $search = $('<input type="text" class="form-control input-sm" placeholder="Search dashboards">').appendTo($pop);
				const $rows = $('<div class="ekka-pop-rows"></div>').appendTo($pop);
				const draw = function () {
					const text = ($search.val() || "").toLowerCase();
					const open = dashboards.filter(function (d) { return !d.deleted && d.label.toLowerCase().indexOf(text) !== -1; });
					const part = function (title, rows) {
						if (!rows.length) return "";
						return (
							'<div class="ekka-pop-head">' + title + "</div>" +
							rows.map(function (d) {
								return (
									'<div class="ekka-pop-row' + (d.name === name ? " ekka-pop-on" : "") + '" data-name="' + esc(d.name) + '">' +
									'<span class="ekka-pop-star' + (d.favourite ? " ekka-on" : "") + '" title="Favourite">' + (d.favourite ? "&#9733;" : "&#9734;") + "</span>" +
									'<span class="ekka-pop-label">' + esc(d.label) + "</span></div>"
								);
							}).join("")
						);
					};
					$rows.html(
						part("Favourites", open.filter(function (d) { return d.favourite; })) +
						part("All Dashboards", open.filter(function (d) { return !d.favourite; })) ||
						'<div class="ekka-pop-head">No dashboard found</div>'
					);
				};
				draw();
				$search.on("input", draw);
				$rows.on("click", ".ekka-pop-star", function (e) {
					e.stopPropagation();
					const row = dashboards.filter(function (d) { return d.name === $(e.target).closest(".ekka-pop-row").attr("data-name"); })[0];
					if (!row) return;
					act("favourite", null, row.name).then(function () {
						row.favourite = !row.favourite;
						draw();
						show_names();
					});
				});
				$rows.on("click", ".ekka-pop-row", function () {
					name = $(this).attr("data-name");
					close();
					load();
				});
				$('<a href="#" class="ekka-pop-item ekka-pop-foot">Manage Dashboards</a>').appendTo($pop).on("click", function (e) {
					e.preventDefault();
					close();
					manage();
				});
				setTimeout(function () { $search.trigger("focus"); }, 30);
			});
		};

		const details = function (dashboard, then) {
			const row = dashboards.filter(function (d) { return d.name === dashboard; })[0] || {};
			frappe.prompt(
				[
					{ fieldtype: "Data", fieldname: "label", label: "Dashboard Name", reqd: 1, default: row.label || dashboard },
					{ fieldtype: "Small Text", fieldname: "description", label: "Description", default: dashboard === name ? current.description || "" : "" },
				],
				function (values) {
					act("details", values, dashboard).then(function (r) {
						const renamed = r.message && r.message.name;
						if (renamed && dashboard === name) name = renamed;
						list().then(then);
					});
				},
				"Dashboard Details",
				"Save"
			);
		};
		const clone = function (dashboard, then) {
			frappe.prompt(
				[{ fieldtype: "Data", fieldname: "title", label: "Dashboard Name", reqd: 1, default: label_of(dashboard) + " (Copy)" }],
				function (values) {
					act("clone", values.title, dashboard).then(function (r) {
						list(then ? undefined : r.message.name).then(then);
					});
				},
				"Clone Dashboard",
				"Clone"
			);
		};
		const remove = function (dashboard, then) {
			frappe.confirm("Delete the dashboard " + esc(label_of(dashboard)) + "?", function () {
				act("delete", null, dashboard).then(function () {
					if (dashboard === name) {
						name = null;
						localStorage.removeItem("ekka_dashboard");
					}
					list().then(then);
				});
			});
		};

		// ---- Manage Dashboards: order, favourites, rename, clone, delete and bring back
		const manage = function () {
			const dialog = new frappe.ui.Dialog({ title: "Manage Dashboards", size: "large", fields: [{ fieldtype: "HTML", fieldname: "body" }] });
			const $body = dialog.fields_dict.body.$wrapper.addClass("ekka-an-manage");
			const draw = function () {
				$body.html(
					'<table class="table table-bordered"><thead><tr><th style="width:36px"></th><th>Dashboard</th><th style="width:330px">Actions</th></tr></thead><tbody>' +
					dashboards.map(function (d, index) {
						const actions = d.deleted
							? '<a href="#" data-do="restore">Restore</a>'
							: '<a href="#" data-do="up"' + (index ? "" : ' class="ekka-off"') + '>&#8593;</a> <a href="#" data-do="down"' +
							  (index < dashboards.length - 1 ? "" : ' class="ekka-off"') + '>&#8595;</a> &middot; <a href="#" data-do="open">Open</a> &middot; ' +
							  '<a href="#" data-do="details">Rename</a> &middot; <a href="#" data-do="clone">Clone</a> &middot; <a href="#" data-do="delete">Delete</a>';
						return (
							'<tr data-name="' + esc(d.name) + '"' + (d.deleted ? ' class="ekka-an-gone"' : "") + '><td><a href="#" data-do="favourite" class="ekka-pop-star' +
							(d.favourite ? " ekka-on" : "") + '">' + (d.favourite ? "&#9733;" : "&#9734;") + "</a></td><td>" + esc(d.label) +
							(d.deleted ? " <i>(deleted)</i>" : "") + "</td><td>" + actions + "</td></tr>"
						);
					}).join("") + "</tbody></table>"
				);
			};
			draw();
			$body.on("click", "a[data-do]", function (e) {
				e.preventDefault();
				const what = $(this).attr("data-do");
				const dashboard = $(this).closest("tr").attr("data-name");
				const index = dashboards.findIndex(function (d) { return d.name === dashboard; });
				if (what === "up" || what === "down") {
					const other = index + (what === "up" ? -1 : 1);
					if (other < 0 || other >= dashboards.length) return;
					const moved = dashboards.splice(index, 1)[0];
					dashboards.splice(other, 0, moved);
					draw();
					act("order_dashboards", dashboards.map(function (d) { return d.name; }));
				} else if (what === "open") {
					name = dashboard;
					dialog.hide();
					load();
				} else if (what === "favourite" || what === "restore") {
					act(what, null, dashboard).then(function () { list().then(draw); });
				} else if (what === "details") details(dashboard, draw);
				else if (what === "clone") clone(dashboard, draw);
				else if (what === "delete") remove(dashboard, draw);
			});
			dialog.show();
		};

		// ---- the user filter
		const open_owner = function () {
			const show = function () {
				popup($owner, function ($pop, close) {
					$pop.addClass("ekka-pop-wide");
					const $search = $('<input type="text" class="form-control input-sm" placeholder="Search users">').appendTo($pop);
					const $rows = $('<div class="ekka-pop-rows"></div>').appendTo($pop);
					const draw = function () {
						const text = ($search.val() || "").toLowerCase();
						$rows.html(
							[""].concat(owners).filter(function (o) { return o.toLowerCase().indexOf(text) !== -1; }).map(function (o) {
								return '<div class="ekka-pop-row' + ((owner || "") === o ? " ekka-pop-on" : "") + '" data-owner="' + esc(o) + '"><span class="ekka-pop-label">' + esc(o || "All Users") + "</span></div>";
							}).join("")
						);
					};
					draw();
					$search.on("input", draw);
					$rows.on("click", ".ekka-pop-row", function () {
						owner = $(this).attr("data-owner") || null;
						close();
						load();
					});
					setTimeout(function () { $search.trigger("focus"); }, 30);
				});
			};
			if (owners) return show();
			frappe.call({ method: BUILDER + "owner_options" }).then(function (r) {
				owners = r.message || [];
				show();
			});
		};

		const reorder = function () {
			const rows = current.components.map(function (c) { return { key: c.key, name: c.name }; });
			const dialog = new frappe.ui.Dialog({
				title: "Reorder Components",
				fields: [{ fieldtype: "HTML", fieldname: "body" }],
				primary_action_label: "Save",
				primary_action: function () {
					act("reorder", rows.map(function (row) { return row.key; })).then(function () {
						dialog.hide();
						load();
					});
				},
			});
			const $body = dialog.fields_dict.body.$wrapper.addClass("ekka-an-manage");
			const draw = function () {
				$body.html(
					'<table class="table table-bordered"><tbody>' +
					rows.map(function (row, index) {
						return (
							'<tr data-index="' + index + '"><td>' + esc(row.name) + '</td><td style="width:70px"><a href="#" data-do="up"' + (index ? "" : ' class="ekka-off"') +
							'>&#8593;</a> <a href="#" data-do="down"' + (index < rows.length - 1 ? "" : ' class="ekka-off"') + ">&#8595;</a></td></tr>"
						);
					}).join("") + "</tbody></table>"
				);
			};
			draw();
			$body.on("click", "a[data-do]", function (e) {
				e.preventDefault();
				const index = cint($(this).closest("tr").attr("data-index"));
				const other = index + ($(this).attr("data-do") === "up" ? -1 : 1);
				if (other < 0 || other >= rows.length) return;
				rows.splice(other, 0, rows.splice(index, 1)[0]);
				draw();
			});
			dialog.show();
		};

		// ---- the menu of one component
		const component_at = function ($tile) {
			const key = $tile.attr("data-ekka-key");
			return current.components.filter(function (c) { return String(c.key) === key; })[0];
		};
		const print_tile = function ($tile, c) {
			const sheets = $('link[rel="stylesheet"]').map(function () { return '<link rel="stylesheet" href="' + this.href + '">'; }).get().join("");
			const w = window.open("", "_blank");
			if (!w) return frappe.msgprint("Allow pop-ups for this site to print a component.");
			w.document.write(
				"<html><head><title>" + esc(c.name) + "</title>" + sheets + '</head><body style="padding:24px;background:#fff"><div class="ekka-an-grid" style="display:block;max-width:820px">' +
				$tile[0].outerHTML.replace(/style="[^"]*grid-column[^"]*"/, 'style="min-height:420px"') + "</div></body></html>"
			);
			w.document.close();
			setTimeout(function () { w.focus(); w.print(); }, 900);
		};
		const download_tile = function (c) {
			const measures = (c.measures || []).map(function (m) { return (m && m.label) || "Value"; });
			const lines = [];
			const walk = function (groups, trail) {
				(groups || []).forEach(function (g) {
					if (g.children && g.children.length) walk(g.children, trail.concat([g.label]));
					else lines.push(trail.concat([g.label]).concat(g.values || []));
				});
			};
			if (c.sub) c.sub.forEach(function (s) { lines.push([s.name].concat(s.total || [])); });
			else walk(c.groups, []);
			if (!lines.length) lines.push([c.name].concat(c.total || []));
			const depth = Math.max.apply(null, lines.map(function (l) { return l.length; })) - Math.max(measures.length, 1);
			const head = [];
			for (let i = 0; i < depth; i++) head.push(i ? "Group " + (i + 1) : c.name);
			const text = [head.concat(measures.length ? measures : ["Value"])].concat(lines).map(function (l) { return l.map(csv_cell).join(","); }).join("\r\n");
			const link = document.createElement("a");
			link.href = URL.createObjectURL(new Blob(["\ufeff" + text], { type: "text/csv" }));
			link.download = c.name.replace(/[^\w\- ]+/g, "").trim() + ".csv";
			link.click();
		};

		$grid.on("click", ".ekka-tile-more", function (e) {
			e.preventDefault();
			e.stopPropagation();
			const $tile = $(this).closest(".ekka-tile");
			const c = component_at($tile);
			if (!c) return;
			menu($(this), [
				{ label: "Clone", run: function () { act("clone_component", { key: c.key }).then(load); } },
				{
					label: "Edit",
					run: function () {
						if (c.custom && c.definition) return component_builder(name, c.definition, load);
						frappe.prompt([{ fieldtype: "Data", fieldname: "title", label: "Component Name", reqd: 1, default: c.name }], function (values) {
							act("rename_component", { key: c.key, title: values.title }).then(load);
						}, "Edit Component", "Save");
					},
				},
				{
					label: "Delete",
					run: function () {
						frappe.confirm("Delete the component " + esc(c.name) + " from this dashboard?", function () {
							act("delete_component", { key: c.key }).then(load);
						});
					},
				},
				{ label: "Print", run: function () { print_tile($tile, c); } },
				{
					label: "Move to another Dashboard",
					run: function () {
						const others = dashboards.filter(function (d) { return d.name !== name && !d.deleted; });
						frappe.prompt([{ fieldtype: "Select", fieldname: "to", label: "Dashboard", reqd: 1, options: others.map(function (d) { return d.label; }) }], function (values) {
							const target = others.filter(function (d) { return d.label === values.to; })[0];
							act("move_component", { key: c.key, to: target.name }).then(load);
						}, "Move to another Dashboard", "Move");
					},
				},
				{ label: "Download", run: function () { download_tile(c); } },
				{ label: c.favourite ? "Remove from Favorites" : "Add as Favorite", run: function () { act("favourite_component", { key: c.key }).then(load); } },
				{
					label: c.home ? "Remove from Home" : "Add to Home",
					run: function () {
						frappe.call({ method: BUILDER + "home_toggle", type: "POST", args: { dashboard: name, key: c.key } }).then(function (r) {
							c.home = !!r.message;
							frappe.show_alert({ message: c.home ? "Added to Home" : "Removed from Home", indicator: "green" });
						});
					},
				},
			]);
		});
		$grid.on("click", "[data-ekka-path]", function (e) {
			e.stopPropagation();
			const $tile = $(this).closest(".ekka-tile");
			const args = { dashboard: $tile.attr("data-ekka-source") || name, path: $(this).attr("data-ekka-path"), owner: owner || "" };
			if ($tile.attr("data-ekka-id")) {
				args.dashboard = name;
				args.component_id = $tile.attr("data-ekka-id");
			} else args.index = $tile.attr("data-ekka-index");
			if ($(this).attr("data-ekka-sub") !== undefined) args.sub = $(this).attr("data-ekka-sub");
			open_drill(args);
		});

		$picker.on("click", open_picker);
		$owner.on("click", open_owner);
		$details.on("click", function () { if (name) details(name); });
		$refresh.on("click", load);
		$add.on("click", function () { if (name) component_builder(name, null, load); });
		$create.on("click", function () {
			frappe.prompt([{ fieldtype: "Data", fieldname: "title", label: "Dashboard Name", reqd: 1 }], function (values) {
				frappe.call({ method: BUILDER + "save_dashboard", args: { title: values.title } }).then(function (r) {
					list(r.message.name);
				});
			}, "Create Dashboard", "Save");
		});
		$more.on("click", function () {
			if (!name) return;
			menu($more, [
				{ label: "Add Dashboard Filters", run: open_owner },
				{ label: "Clone", run: function () { clone(name); } },
				{ label: "Reorder", run: reorder },
				{ label: "View in Full Screen", run: function () { if ($main[0].requestFullscreen) $main[0].requestFullscreen(); } },
				{ label: "Delete", run: function () { remove(name); } },
			]);
		});
		list();
	};

	// ------------------------------------------------------------ reports

	const PAGE_SIZE = 100;

	const cell = function (value, column) {
		if (value === null || value === undefined || value === "") return "-";
		// an amount that was never filled in is stored as zero; show it blank, as a dash
		if (column.type === "currency") return value ? esc(money(value)) : "-";
		if (column.type === "datetime" || column.type === "date") return esc(frappe.datetime.str_to_user(value));
		if (column.type === "number") return esc(number(value));
		return esc(value);
	};

	const amount = function (column, value) {
		return column.type === "currency" ? money(value) : number(value);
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
			if (report.definition) {
				$('<button class="btn btn-default btn-sm">Edit</button>').appendTo($head).on("click", function () {
					report_builder(report.definition, report.id || null, function (saved) {
						if (saved.name === report.name) show_report(page, $main, saved.name);
						else frappe.set_route("ekka-reports", saved.name);
					});
				});
			}
			if (report.custom) {
				const standard = !!report.standard;
				$('<button class="btn btn-default btn-sm"></button>').text(standard ? "Reset" : "Delete").appendTo($head).on("click", function () {
					frappe.confirm(
						standard ? "Put the report " + esc(report.name) + " back to how it was before it was changed?" : "Delete the report " + esc(report.name) + "?",
						function () {
							frappe.call({ method: BUILDER + "delete_view", args: { view_id: report.id } }).then(function () {
								if (standard) show_report(page, $main, report.name);
								else frappe.set_route("ekka-reports");
							});
						}
					);
				});
			}
			if (report.filters_text && report.filters_text.length) {
				$('<div class="ekka-rep-desc"></div>').html(criteria_html(report.filters_text)).appendTo($main);
			}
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
					html += '<th class="' + (col.type === "currency" || col.type === "number" ? "ekka-num" : "") + '">' + esc(col.label) + "</th>";
				});
				html += "</tr></thead><tbody>";
				let last_group = null;
				visible.forEach(function (row) {
					if (report.group_label && row.group !== last_group) {
						last_group = row.group;
						const stat = group_stats[row.group];
						let extra = "";
						report.sum_columns.forEach(function (index) {
							extra += " &middot; Sum of " + esc(report.columns[index].label) + ": <b>" + esc(amount(report.columns[index], stat.sums[index])) + "</b>";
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
						html += '<td class="' + (col.type === "currency" || col.type === "number" ? "ekka-num" : "") + '">' + inner + "</td>";
					});
					html += "</tr>";
				});
				if (!visible.length) html += '<tr><td colspan="' + report.columns.length + '" class="ekka-tile-empty">No records</td></tr>';
				if (report.sum_columns.length && rows.length) {
					html += '<tr class="ekka-rep-total">';
					report.columns.forEach(function (col, index) {
						if (report.sum_columns.indexOf(index) >= 0) {
							const sum = rows.reduce(function (total, row) { return total + (row.values[index] || 0); }, 0);
							html += '<td class="ekka-num">' + esc(amount(col, sum)) + "</td>";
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
			$('<button class="btn btn-primary btn-sm">Create Report</button>').appendTo($head).on("click", function () {
				report_builder(null, null, function (saved) { frappe.set_route("ekka-reports", saved.name); });
			});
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

	// ------------------------------------------------------------ Home: the tiles a user added from the dashboards

	const HOME_PAGE = "Ekka Windows";
	const draw_home = function () {
		const route = frappe.get_route() || [];
		if (route[0] !== "Workspaces" || route[1] !== HOME_PAGE) return;
		frappe.call({ method: BUILDER + "home_tiles" }).then(function (r) {
			const rows = (r.message || {}).components || [];
			const $page = $("#page-Workspaces .layout-main-section").first();
			const now = frappe.get_route() || [];
			$page.find(".ekka-home").remove();
			if (!$page.length || !rows.length || now[1] !== HOME_PAGE) return;
			const $box = $('<div class="ekka-home"><div class="ekka-home-title">My Dashboard</div><div class="ekka-an-grid"></div></div>');
			const $editor = $page.children(".editor-js-container").first();
			if ($editor.length) $box.insertBefore($editor);
			else $box.prependTo($page);
			const $grid = $box.find(".ekka-an-grid").html(rows.map(tile_html).join(""));
			$grid.children(".ekka-tile").each(function (i) { $(this).data("ekka-row", rows[i]); });
			$grid.on("click", ".ekka-tile-more", function (e) {
				e.preventDefault();
				e.stopPropagation();
				const c = $(this).closest(".ekka-tile").data("ekka-row");
				menu($(this), [
					{
						label: "Open Dashboard",
						run: function () {
							localStorage.setItem("ekka_dashboard", c.dashboard);
							frappe.set_route("ekka-analytics");
						},
					},
					{
						label: "Remove from Home",
						run: function () {
							frappe.call({ method: BUILDER + "home_toggle", type: "POST", args: { dashboard: c.dashboard, key: c.key } }).then(draw_home);
						},
					},
				]);
			});
			$grid.on("click", "[data-ekka-path]", function (e) {
				e.stopPropagation();
				const $tile = $(this).closest(".ekka-tile");
				const c = $tile.data("ekka-row");
				const args = { dashboard: $tile.attr("data-ekka-source") || c.dashboard, path: $(this).attr("data-ekka-path"), owner: "" };
				if ($tile.attr("data-ekka-id")) {
					args.dashboard = c.dashboard;
					args.component_id = $tile.attr("data-ekka-id");
				} else args.index = $tile.attr("data-ekka-index");
				if ($(this).attr("data-ekka-sub") !== undefined) args.sub = $(this).attr("data-ekka-sub");
				open_drill(args);
			});
		});
	};
	$(function () {
		setTimeout(draw_home, 1500);
		if (frappe.router && frappe.router.on) frappe.router.on("change", function () { setTimeout(draw_home, 900); });
	});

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
