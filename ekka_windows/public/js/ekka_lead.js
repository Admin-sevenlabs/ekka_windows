// Ekka Windows: lead form (status choices, state from city) and the lead and opportunity lists
frappe.provide("ekka_windows");

(function () {
	const RETIRED = ["Do not Contact", "Opportunity"];

	// ------------------------------------------------------------ city -> state

	const CITIES = {
		"Uttar Pradesh": "Agra,Aligarh,Ambedkar Nagar,Amethi,Amroha,Auraiya,Ayodhya,Azamgarh,Baghpat,Bahraich,Ballia,Balrampur,Banda,Barabanki,Bareilly,Barsana,Basti,Bhadohi,Bijnor,Budaun,Bulandshahr,Chandauli,Chitrakoot,Deoria,Etah,Etawah,Faizabad,Farrukhabad,Fatehabad,Fatehpur,Fatehpur Sikri,Firozabad,Gautam Buddha Nagar,Ghaziabad,Ghazipur,Gokul,Gonda,Gorakhpur,Govardhan,Goverdhan,Greater Noida,Hamirpur UP,Hapur,Hardoi,Hathras,Jalaun,Jaunpur,Jhansi,Kannauj,Kanpur,Kasganj,Kaushambi,Khair,Khurja,Kosi Kalan,Kushinagar,Lakhimpur Kheri,Lalitpur,Lucknow,Maharajganj,Mahoba,Mainpuri,Mathura,Mau,Meerut,Mirzapur,Modinagar,Moradabad,Muzaffarnagar,Noida,Orai,Pilibhit,Pratapgarh,Prayagraj,Allahabad,Raebareli,Rampur,Saharanpur,Sahaswan,Sambhal,Sant Kabir Nagar,Shahjahanpur,Shamli,Shikohabad,Shravasti,Siddharthnagar,Sirsaganj,Sitapur,Sonbhadra,Sultanpur,Tundla,Unnao,Varanasi,Vrindavan",
		"Rajasthan": "Ajmer,Alwar,Banswara,Baran,Barmer,Beawar,Bharatpur,Bhilwara,Bhiwadi,Bikaner,Bundi,Chittorgarh,Churu,Dausa,Dholpur,Dungarpur,Hanumangarh,Jaipur,Jaisalmer,Jalore,Jhalawar,Jhunjhunu,Jodhpur,Karauli,Kota,Nagaur,Neemrana,Pali,Rajsamand,Sawai Madhopur,Sikar,Sirohi,Sri Ganganagar,Tonk,Udaipur",
		"Madhya Pradesh": "Ashoknagar,Balaghat,Betul,Bhind,Bhopal,Burhanpur,Chhatarpur,Chhindwara,Damoh,Datia,Dewas,Dhar,Guna,Gwalior,Hoshangabad,Indore,Itarsi,Jabalpur,Katni,Khajuraho,Khandwa,Khargone,Mandsaur,Morena,Narsinghpur,Neemuch,Panna,Ratlam,Rewa,Sagar,Satna,Sehore,Seoni,Shahdol,Sheopur,Shivpuri,Singrauli,Tikamgarh,Ujjain,Vidisha",
		"Haryana": "Ambala,Bahadurgarh,Ballabgarh,Ballabhgarh,Bhiwani,Faridabad,Gurgaon,Gurugram,Hisar,Hodal,Jhajjar,Jind,Kaithal,Karnal,Kurukshetra,Mahendragarh,Manesar,Narnaul,Nuh,Palwal,Panchkula,Panipat,Rewari,Rohtak,Sirsa,Sonipat,Yamunanagar",
		"Uttarakhand": "Almora,Dehradun,Haldwani,Haridwar,Kashipur,Kotdwar,Mussoorie,Nainital,Pauri,Pithoragarh,Rishikesh,Roorkee,Rudrapur,Tehri,Udham Singh Nagar",
		"Punjab": "Amritsar,Bathinda,Firozpur,Gurdaspur,Hoshiarpur,Jalandhar,Kapurthala,Khanna,Ludhiana,Moga,Mohali,Pathankot,Patiala,Phagwara,Sangrur,Zirakpur",
		"Himachal Pradesh": "Baddi,Dharamshala,Kullu,Manali,Mandi,Shimla,Solan,Una",
		"Bihar": "Arrah,Begusarai,Bhagalpur,Chapra,Darbhanga,Gaya,Hajipur,Katihar,Motihari,Muzaffarpur,Nalanda,Patna,Purnia,Samastipur,Sasaram,Siwan",
		"Jharkhand": "Bokaro,Deoghar,Dhanbad,Hazaribagh,Jamshedpur,Ranchi",
		"Gujarat": "Ahmedabad,Anand,Ankleshwar,Bharuch,Bhavnagar,Bhuj,Gandhidham,Gandhinagar,Jamnagar,Junagadh,Mehsana,Morbi,Navsari,Rajkot,Surat,Vadodara,Valsad,Vapi",
		"Maharashtra": "Ahmednagar,Akola,Amravati,Aurangabad,Chandrapur,Jalgaon,Kolhapur,Latur,Mumbai,Nagpur,Nanded,Nashik,Navi Mumbai,Panvel,Pune,Sangli,Satara,Solapur,Thane",
		"Goa": "Mapusa,Margao,Panaji,Ponda,Vasco da Gama",
		"Karnataka": "Ballari,Belagavi,Bengaluru,Bangalore,Davanagere,Hubballi,Hubli,Kalaburagi,Mangaluru,Mangalore,Mysuru,Mysore,Shivamogga,Tumakuru,Udupi",
		"Tamil Nadu": "Chennai,Coimbatore,Erode,Hosur,Kanchipuram,Madurai,Salem,Thanjavur,Tiruchirappalli,Tirunelveli,Tiruppur,Vellore",
		"Kerala": "Alappuzha,Ernakulam,Kannur,Kochi,Kollam,Kottayam,Kozhikode,Malappuram,Palakkad,Thiruvananthapuram,Thrissur",
		"Telangana": "Hyderabad,Karimnagar,Khammam,Nizamabad,Secunderabad,Warangal",
		"Andhra Pradesh": "Anantapur,Guntur,Kakinada,Kurnool,Nellore,Rajahmundry,Tirupati,Vijayawada,Visakhapatnam",
		"Odisha": "Balasore,Berhampur,Bhubaneswar,Cuttack,Puri,Rourkela,Sambalpur",
		"West Bengal": "Asansol,Darjeeling,Durgapur,Haldia,Howrah,Kharagpur,Kolkata,Malda,Siliguri",
		"Chhattisgarh": "Bhilai,Bilaspur,Durg,Jagdalpur,Korba,Raigarh,Raipur,Rajnandgaon",
		"Assam": "Dibrugarh,Guwahati,Jorhat,Nagaon,Silchar,Tezpur,Tinsukia",
		"Meghalaya": "Shillong", "Manipur": "Imphal", "Mizoram": "Aizawl", "Nagaland": "Dimapur,Kohima",
		"Tripura": "Agartala", "Sikkim": "Gangtok", "Arunachal Pradesh": "Itanagar",
	};
	const STATE_OF = {};
	Object.keys(CITIES).forEach(function (state) {
		CITIES[state].split(",").forEach(function (city) { STATE_OF[city.toLowerCase()] = state; });
	});
	const state_of = function (city) {
		return STATE_OF[String(city || "").trim().replace(/\s+/g, " ").toLowerCase()];
	};
	ekka_windows.state_of_city = state_of;

	const city_choices = function (frm) {
		const field = frm.fields_dict.city;
		if (!field || !field.$input) return;
		if (!document.getElementById("ekka-cities")) {
			const $list = $('<datalist id="ekka-cities"></datalist>').appendTo(document.body);
			[].concat.apply([], Object.keys(CITIES).map(function (s) { return CITIES[s].split(","); })).sort().forEach(function (city) {
				$("<option>").attr("value", city).appendTo($list);
			});
		}
		field.$input.attr({ list: "ekka-cities", autocomplete: "off" });
	};

	// ------------------------------------------------------------ status choices

	const status_choices = function (frm) {
		const field = frm.fields_dict.custom_lead_status;
		const full = frappe.meta.get_docfield("Lead", "custom_lead_status");
		if (!field || !full) return;
		const all = String(full.options || "").split("\n");
		const current = frm.doc.custom_lead_status;
		// an older lead keeps showing the status it already has
		frm.set_df_property("custom_lead_status", "options", all.filter(function (o) { return RETIRED.indexOf(o) === -1 || o === current; }).join("\n"));
	};

	frappe.ui.form.on("Lead", {
		refresh: function (frm) {
			status_choices(frm);
			city_choices(frm);
		},
		city: function (frm) {
			const state = state_of(frm.doc.city);
			const field = frappe.meta.get_docfield("Lead", "state");
			const known = String((field && field.options) || "").split("\n");
			if (state && known.indexOf(state) !== -1 && frm.doc.state !== state) frm.set_value("state", state);
		},
	});

	// ------------------------------------------------------------ lists

	const starred_rows = function (listview) {
		const args = listview.get_args();
		const filters = (args.filters || []).slice();
		if (filters.some(function (f) { return f[1] === "_liked_by"; })) return Promise.resolve([]);
		filters.push(["Opportunity", "_liked_by", "like", '%"' + frappe.session.user + '"%']);
		return new Promise(function (resolve) {
			frappe.call({
				method: "frappe.desk.reportview.get",
				args: Object.assign({}, args, { filters: filters, start: 0, page_length: 50 }),
				callback: function (r) {
					const data = r.message || [];
					resolve(Array.isArray(data) ? data : frappe.utils.dict(data.keys, data.values));
				},
				error: function () { resolve([]); },
			});
		});
	};

	const is_opportunity_list = function (listview) {
		return listview.doctype === "Opportunity" && listview.view_name === "List";
	};

	const patch_lists = function () {
		const proto = frappe.views && frappe.views.ListView && frappe.views.ListView.prototype;
		if (!proto || proto.ekka_lists) return !!proto;
		proto.ekka_lists = true;

		// converted leads stay out of the lead list unless the list asks for them
		const get_args = proto.get_args;
		proto.get_args = function () {
			const args = get_args.apply(this, arguments);
			if (this.doctype === "Lead" && Array.isArray(args.filters) && !args.filters.some(function (f) { return f[1] === "custom_converted"; })) {
				args.filters = args.filters.concat([["Lead", "custom_converted", "=", 0]]);
			}
			return args;
		};

		// opportunities the user has starred come first
		const refresh = proto.refresh;
		proto.refresh = function () {
			if (!is_opportunity_list(this)) return refresh.apply(this, arguments);
			const me = this;
			const given = arguments;
			const turn = (me.ekka_turn = (me.ekka_turn || 0) + 1);
			return starred_rows(me).then(function (rows) {
				if (turn !== me.ekka_turn) return;
				me.ekka_starred = rows;
				return refresh.apply(me, given);
			});
		};
		const prepare_data = proto.prepare_data;
		proto.prepare_data = function () {
			prepare_data.apply(this, arguments);
			const top = is_opportunity_list(this) ? this.ekka_starred || [] : [];
			if (!top.length) return;
			const names = top.map(function (d) { return d.name; });
			this.data = top.concat(this.data.filter(function (d) { return names.indexOf(d.name) === -1; }));
		};
		return true;
	};

	$(function () {
		if (!patch_lists()) {
			const timer = setInterval(function () { if (patch_lists()) clearInterval(timer); }, 300);
		}
		document.addEventListener("click", function (e) {
			if (!e.target.closest || !e.target.closest(".list-row .like-action, .list-row-container .like-action")) return;
			const listview = window.cur_list;
			if (!listview || !is_opportunity_list(listview)) return;
			setTimeout(function () {
				listview.last_args = null;
				listview.refresh();
			}, 900);
		}, true);
	});

	// the owner is the user who makes the record; only a System Manager changes it
	frappe.ui.form.on("Lead", {
		refresh: function (frm) {
			if (frm.fields_dict.lead_owner) frm.set_df_property("lead_owner", "read_only", frappe.user.has_role("System Manager") ? 0 : 1);
		},
	});
})();
