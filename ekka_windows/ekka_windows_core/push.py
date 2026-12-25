"""Device notifications: an alert reaches the phone or the computer even when the CRM is not open.

The browser of each device registers itself here. When an alert is written for a user, the
browser's own notification service is asked to wake that device; the device then reads the
alert from the CRM and shows it. Nothing about the alert passes through the outside service.
"""

import base64
import hashlib
import html
import json
import time
from urllib.parse import urlparse

import frappe
import requests
from frappe import _
from frappe.utils import add_to_date, now_datetime, strip_html
from frappe.utils.password import get_decrypted_password, set_encrypted_password

DEVICE = "Ekka Push Device"
# the notification services of Chrome and Android, Firefox, Edge and Windows, Safari and iPhone
SERVICES = ("fcm.googleapis.com", "push.services.mozilla.com", "notify.windows.com", "push.apple.com")
MAX_DEVICES = 10
QUIET_TYPES = ("Energy Point",)


def _b64(raw):
	return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _key():
	"""The site's own signing key, made once and kept encrypted."""
	from cryptography.hazmat.primitives import serialization
	from cryptography.hazmat.primitives.asymmetric import ec

	pem = get_decrypted_password(DEVICE, "site", "signing_key", raise_exception=False)
	if pem:
		return serialization.load_pem_private_key(pem.encode(), password=None)
	key = ec.generate_private_key(ec.SECP256R1())
	pem = key.private_bytes(
		serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
	).decode()
	set_encrypted_password(DEVICE, "site", pem, "signing_key")
	return key


def _public(key):
	from cryptography.hazmat.primitives import serialization

	return _b64(key.public_key().public_bytes(
		serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
	))


def _token(key, audience):
	from cryptography.hazmat.primitives import hashes
	from cryptography.hazmat.primitives.asymmetric import ec
	from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature

	pack = lambda value: _b64(json.dumps(value, separators=(",", ":")).encode())  # noqa: E731
	text = "{0}.{1}".format(
		pack({"typ": "JWT", "alg": "ES256"}),
		pack({"aud": audience, "exp": int(time.time()) + 12 * 3600, "sub": frappe.utils.get_url()}),
	)
	r, s = decode_dss_signature(key.sign(text.encode(), ec.ECDSA(hashes.SHA256())))
	return "{0}.{1}".format(text, _b64(r.to_bytes(32, "big") + s.to_bytes(32, "big")))


def setup():
	"""Run after an update: the signing key exists before the first device asks for it."""
	if frappe.db.exists("DocType", DEVICE):
		_key()


def _hash(endpoint):
	return hashlib.sha256(endpoint.encode()).hexdigest()


def _checked(endpoint):
	endpoint = str(endpoint or "").strip()
	parsed = urlparse(endpoint)
	host = (parsed.hostname or "").lower()
	known = any(host == service or host.endswith("." + service) for service in SERVICES)
	if parsed.scheme != "https" or len(endpoint) > 1000 or not known:
		frappe.throw(_("This device cannot receive notifications."))
	return endpoint


# ---------------------------------------------------------------- called by the browser

@frappe.whitelist()
def public_key():
	return _public(_key())


@frappe.whitelist(methods=["POST"])
def subscribe(endpoint):
	"""This device shows the alerts of the user now logged in on it."""
	endpoint = _checked(endpoint)
	me = frappe.session.user
	name = frappe.db.get_value(DEVICE, {"endpoint_hash": _hash(endpoint)}, "name")
	if name:
		frappe.db.set_value(DEVICE, name, "user", me)
		return name
	doc = frappe.get_doc({"doctype": DEVICE, "user": me, "endpoint": endpoint, "endpoint_hash": _hash(endpoint)})
	doc.insert(ignore_permissions=True)
	for old in frappe.get_all(DEVICE, filters={"user": me}, order_by="creation desc", pluck="name")[MAX_DEVICES:]:
		frappe.delete_doc(DEVICE, old, ignore_permissions=True, force=True)
	return doc.name


@frappe.whitelist(methods=["POST"])
def unsubscribe(endpoint):
	name = frappe.db.get_value(DEVICE, {"endpoint_hash": _hash(str(endpoint or "").strip()), "user": frappe.session.user}, "name")
	if name:
		frappe.delete_doc(DEVICE, name, ignore_permissions=True, force=True)
	return bool(name)


@frappe.whitelist()
def latest():
	"""The newest unread alerts of the user, read by the device when it is woken."""
	if frappe.cache().get_value("ekka_push_test:" + frappe.session.user):
		frappe.cache().delete_value("ekka_push_test:" + frappe.session.user)
		return [{"id": "test", "text": _("Notifications are on for this device."), "doctype": "", "name": ""}]
	rows = frappe.get_all(
		"Notification Log",
		filters={
			"for_user": frappe.session.user,
			"read": 0,
			"creation": [">", add_to_date(now_datetime(), minutes=-3)],
			"type": ["not in", QUIET_TYPES],
		},
		fields=["name", "subject", "document_type", "document_name"],
		order_by="creation desc",
		limit_page_length=3,
	)
	return [
		{
			"id": row.name,
			"text": html.unescape(strip_html(row.subject or "")).strip(),
			"doctype": row.document_type,
			"name": row.document_name,
		}
		for row in rows
	]


@frappe.whitelist(methods=["POST"])
def test():
	"""Sent once when a device is switched on, so the user sees a notification arrive."""
	me = frappe.session.user
	frappe.cache().set_value("ekka_push_test:" + me, 1, expires_in_sec=60)
	return send(me)


# ---------------------------------------------------------------- sending

def notify(doc, method=None):
	"""Every alert written for a user: an assignment also rings on screen, and the device is woken."""
	try:
		from ekka_windows.ekka_windows_core import alerts

		user = doc.for_user
		if not user or doc.type in QUIET_TYPES or alerts._muted():
			return
		if doc.type == "Assignment":
			alerts._pop(
				user, _("Assigned to you"), html.unescape(strip_html(doc.subject or "")).strip(),
				doc.document_type, doc.document_name, "orange", kind="alarm",
			)
		queue(user)
	except Exception:
		frappe.log_error(title="Ekka: device notification", message=frappe.get_traceback())


def queue(user):
	"""Wake the user's devices in the background; alerts written in the same moment share one wake."""
	key = "ekka_push:" + user
	if frappe.cache().get_value(key) or not frappe.db.exists(DEVICE, {"user": user}):
		return
	frappe.cache().set_value(key, 1, expires_in_sec=2)
	frappe.enqueue(
		"ekka_windows.ekka_windows_core.push.send", queue="short", enqueue_after_commit=True, for_user=user
	)


def send(for_user):
	"""Ask each device's notification service to wake it. A device that is gone is forgotten."""
	rows = frappe.get_all(DEVICE, filters={"user": for_user}, fields=["name", "endpoint"])
	if not rows:
		return 0
	key = _key()
	public = _public(key)
	sent = 0
	for row in rows:
		parsed = urlparse(row.endpoint)
		headers = {
			"TTL": "86400",
			"Urgency": "high",
			"Content-Length": "0",
			"Authorization": "vapid t={0}, k={1}".format(_token(key, "{0}://{1}".format(parsed.scheme, parsed.netloc)), public),
		}
		try:
			response = requests.post(row.endpoint, headers=headers, timeout=10)
		except requests.RequestException:
			continue
		if response.status_code in (404, 410):
			frappe.delete_doc(DEVICE, row.name, ignore_permissions=True, force=True)
		elif response.status_code >= 400:
			frappe.log_error(
				title="Ekka: device notification refused",
				message="{0} {1}\n{2}".format(response.status_code, parsed.netloc, response.text[:500]),
			)
		else:
			sent += 1
	frappe.db.commit()
	return sent
