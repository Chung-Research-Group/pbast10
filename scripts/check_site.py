#!/usr/bin/env python3
"""Dependency-free checks for common static-site regressions."""

from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlparse
from datetime import date, datetime
import hashlib
import json
import math
import re
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
HTML_FILES = sorted(ROOT.glob("*.html"))
errors = []
titles = {}
descriptions = {}
footer_date_pattern = re.compile(
    r'<time datetime="(\d{4}-\d{2}-\d{2})" data-site-updated>'
    r'Updated ([A-Za-z]+ \d{1,2}, \d{4})</time>'
)


class PageParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.title = ""
        self.title_count = 0
        self.in_title = False
        self.h1_count = 0
        self.description = ""
        self.canonical = ""
        self.links = []
        self.images = []

    def handle_starttag(self, tag, attrs):
        data = dict(attrs)
        if tag == "title":
            self.title_count += 1
            self.in_title = True
        elif tag == "h1":
            self.h1_count += 1
        elif tag == "meta" and data.get("name") == "description":
            self.description = data.get("content", "").strip()
        elif tag == "link" and data.get("rel") == "canonical":
            self.canonical = data.get("href", "")
        elif tag == "a" and data.get("href"):
            self.links.append(data["href"])
        elif tag == "img":
            self.images.append(data)

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False

    def handle_data(self, data):
        if self.in_title:
            self.title += data


for path in HTML_FILES:
    source = path.read_text(encoding="utf-8")
    parser = PageParser()
    parser.feed(source)
    rel = path.name

    if re.search(r'''(?:name|value)=["']abstract-submission["']|submit (?:an |your )?abstract\b|call for abstracts''', source, re.I):
        errors.append(f"{rel}: new abstract submissions must remain closed")

    if parser.h1_count != 1:
        errors.append(f"{rel}: expected one h1, found {parser.h1_count}")
    if parser.title_count != 1:
        errors.append(f"{rel}: expected one title, found {parser.title_count}")
    if not parser.title.strip():
        errors.append(f"{rel}: missing title")
    elif parser.title in titles:
        errors.append(f"{rel}: duplicate title also used by {titles[parser.title]}")
    else:
        titles[parser.title] = rel
    if not parser.description:
        errors.append(f"{rel}: missing description")
    elif parser.description in descriptions:
        errors.append(f"{rel}: duplicate description also used by {descriptions[parser.description]}")
    else:
        descriptions[parser.description] = rel
    if rel not in {"404.html", "thank-you.html"} and not parser.canonical:
        errors.append(f"{rel}: missing canonical URL")
    if "forms.gle" in source or "fonts.googleapis.com" in source:
        errors.append(f"{rel}: blocked external Google dependency remains")
    if "pbast10.org@gmail.com" in source:
        errors.append(f"{rel}: retired Gmail contact remains")

    if 'class="site-footer"' in source:
        footer_dates = footer_date_pattern.findall(source)
        if len(footer_dates) != 1:
            errors.append(f"{rel}: expected one valid site-update footer marker, found {len(footer_dates)}")
        else:
            iso_text, display_text = footer_dates[0]
            try:
                iso_date = date.fromisoformat(iso_text)
                display_date = datetime.strptime(display_text, "%B %d, %Y").date()
                if iso_date != display_date:
                    errors.append(f"{rel}: footer update datetime and visible date do not match")
            except ValueError:
                errors.append(f"{rel}: footer update date is invalid")

    for image in parser.images:
        src = image.get("src", "")
        if not image.get("alt") and image.get("alt") != "":
            errors.append(f"{rel}: image missing alt attribute ({src})")
        if src.startswith(("http://", "https://")):
            errors.append(f"{rel}: externally hosted image ({src})")
        elif src and not (ROOT / src).exists():
            errors.append(f"{rel}: missing image ({src})")

    for href in parser.links:
        parsed = urlparse(href)
        if parsed.scheme or href.startswith(("#", "mailto:", "tel:")):
            continue
        target = href.split("#", 1)[0].split("?", 1)[0]
        if target and not (ROOT / target).exists():
            errors.append(f"{rel}: broken internal link ({href})")

if not (ROOT / "robots.txt").exists() or not (ROOT / "sitemap.xml").exists():
    errors.append("robots.txt or sitemap.xml is missing")

revision_source = (ROOT / "revise-abstract.html").read_text(encoding="utf-8")
for marker in ('name="abstract-revision"', "data-country-autocomplete", "data-institution-autocomplete", "js/autocomplete.js"):
    if marker not in revision_source:
        errors.append(f"revise-abstract.html: missing revision integration ({marker})")

if not (ROOT / "js" / "autocomplete.js").exists():
    errors.append("js/autocomplete.js is missing")

home_source = (ROOT / "index.html").read_text(encoding="utf-8")
closed_source = (ROOT / "abstract-submission.html").read_text(encoding="utf-8")
if "Abstract submissions are closed" not in closed_source or "<form" in closed_source.lower():
    errors.append("abstract-submission.html: expected a closure notice without a form")
if not re.search(r'class="hero-actions">.*?Abstract submissions are closed\.', home_source, re.S):
    errors.append("index.html: missing abstract closure notice in the hero")
if '<span>Abstract submission</span><b class="red">Closed</b>' not in home_source:
    errors.append("index.html: important dates must show submissions as closed")

home_sections = ('class="page abstract-cta"', 'id="sponsors-title"', 'id="organized-by-title"')
home_positions = [home_source.find(marker) for marker in home_sections]
if any(position < 0 for position in home_positions):
    errors.append("index.html: missing Abstract Submissions, Sponsors, or Organized by section")
elif home_positions != sorted(home_positions):
    errors.append("index.html: expected section order Abstract Submissions -> Sponsors -> Organized by")

gold_group = re.search(
    r'<div class="sponsor-partner sponsor-partner-gold">(.*?)</div>',
    home_source,
    re.DOTALL,
)
if not gold_group:
    errors.append("index.html: missing Gold Sponsors group")
else:
    gold_parser = PageParser()
    gold_parser.feed(gold_group.group(1))
    expected_gold = [
        ("assets/sponsors/scinco.png", "https://www.scinco.com/"),
        ("assets/sponsors/hanchang.png", "https://www.hanchem.com/"),
        ("assets/sponsors/elim-global.png", "https://www.elim-global.com/"),
    ]
    if [image.get("src") for image in gold_parser.images] != [src for src, _ in expected_gold]:
        errors.append("index.html: Gold Sponsors must include SCINCO, Hanchang and Elim Global exactly once")
    if gold_parser.links != [href for _, href in expected_gold]:
        errors.append("index.html: Gold Sponsor logos must link to their official company websites")
    for marker in ("Gold Sponsors", "한창산업(주)", "(주)엘림글로벌"):
        if marker not in gold_group.group(1):
            errors.append(f"index.html: missing Gold Sponsor label ({marker})")
if 'assets/sponsors/bsd-instrument.png' not in home_source:
    errors.append("index.html: existing BSD Instrument Platinum Sponsor must be retained")

venue_source = (ROOT / "venue.html").read_text(encoding="utf-8")
english_map_src = (
    'src="https://maps.google.com/maps?'
    'q=Baekyangnuri%20The%20Commons%2C%20Yonsei%20University%2C%20Seoul'
    '&amp;hl=en'
)
if english_map_src not in venue_source:
    errors.append("venue.html: Google Maps embed must explicitly use English (hl=en)")

accommodation_source = (ROOT / "accommodation.html").read_text(encoding="utf-8")
if "Somerset Palace Seoul" not in accommodation_source:
    errors.append("accommodation.html: missing Somerset Palace Seoul")
# The hotel and organizing committee requested a Somerset-only accommodation page.
removed_accommodation_hotels = (
    "H Avenue Hotel Idae Sinchon",
    "Hotel The Designers Hongdae",
    "Holiday Inn Express Seoul Hongdae",
    "L7 Hongdae",
    "Brown Suites Sinchon Central",
    "Ever8",
)
for hotel in removed_accommodation_hotels:
    if hotel in accommodation_source:
        errors.append(f"accommodation.html: removed hotel must not be listed ({hotel})")
for marker in (
    "Other recommended hotels", "Six additional hotels", "still being finalized",
    "wait for the official PBAST10 reservation", "somersetpalaceseoul.southkrhotel.com",
):
    if marker in accommodation_source:
        errors.append(f"accommodation.html: obsolete reservation content ({marker})")
# No hotel booking cutoff was agreed. Guard both visible copy and page metadata.
normalized_accommodation_source = " ".join(accommodation_source.split())
for marker in ("2027-04-30", "April 30", "30 April", "30 Apr 2027", "Reservation form deadline"):
    if marker.casefold() in normalized_accommodation_source.casefold():
        errors.append(f"accommodation.html: unagreed reservation deadline remains ({marker})")
for marker in (
    "Special Conference Rates",
    "Discounted room rates are available on a first-come, first-served basis and subject to room availability.",
    "The number of rooms allocated at the special rate is limited.",
    "Early reservation is strongly recommended.",
    "Important Notes",
    "All reservations are handled directly by the hotel.",
    "Cancellation and payment policies are subject to the hotel’s terms stated in the reservation form.",
    "The conference organizers are not responsible for individual booking changes or cancellations.",
):
    if marker not in normalized_accommodation_source:
        errors.append(f"accommodation.html: missing organizer-provided reservation note ({marker})")
for marker in (
    'mailto:christine.park@the-ascott.com', 'mailto:enquiry.seoul@the-ascott.com',
    'tel:+82267308002', 'tel:+82267308888',
    'datetime="2027-05-30"', 'datetime="2027-06-04"',
    'css/somerset-reservations.css',
):
    if marker not in accommodation_source:
        errors.append(f"accommodation.html: missing reservation information ({marker})")
if not (ROOT / "css" / "somerset-reservations.css").exists():
    errors.append("css/somerset-reservations.css is missing")
# Originals supplied by the hotel; update these hashes only with replacement hotel forms.
reservation_form_hashes = {
    "pdf": "0c2de478ea2a31e27a03a8ff765c88bbb79b1c1cae119b7454d7b777256d04d3",
    "docx": "d2fda493f3d9cb8ddc4c6b11c45e0fa1fe4d9833506527a39cfb542986850091",
}
for extension, expected_hash in reservation_form_hashes.items():
    relative_path = f"assets/documents/PBAST10_Somerset_Palace_Reservation_Form_2027.{extension}"
    form_path = ROOT / relative_path
    if f'href="{relative_path}" download' not in accommodation_source:
        errors.append(f"accommodation.html: missing direct reservation form download ({extension})")
    if not form_path.is_file():
        errors.append(f"Missing original reservation form ({relative_path})")
        continue
    data = form_path.read_bytes()
    if hashlib.sha256(data).hexdigest() != expected_hash:
        errors.append(f"Reservation form differs from the hotel-supplied original ({extension})")
    if extension == "pdf" and not data.startswith(b"%PDF-"):
        errors.append("Somerset PDF form has an invalid file signature")
    if extension == "docx":
        try:
            with zipfile.ZipFile(form_path) as document:
                if "word/document.xml" not in document.namelist() or document.testzip() is not None:
                    errors.append("Somerset Word form has an invalid document package")
        except zipfile.BadZipFile:
            errors.append("Somerset Word form is not a valid DOCX file")

for path in HTML_FILES:
    if path.name == "admin/index.html":
        continue
    source = path.read_text(encoding="utf-8")
    if 'class="nav"' in source:
        for marker in ('href="venue.html"', 'href="accommodation.html"'):
            if marker not in source:
                errors.append(f"{path.name}: split venue/accommodation navigation is incomplete ({marker})")

registration_source = (ROOT / "registration.html").read_text(encoding="utf-8")
for marker in ("data-fixed-krw", "https://www.kiche.or.kr/_ScR2/ko", "https://www.kiche.or.kr/_ScR2/en"):
    if marker not in registration_source:
        errors.append(f"registration.html: missing fixed payment information ({marker})")

exchange_rate_path = ROOT / "data" / "exchange-rate.json"
if not exchange_rate_path.exists():
    errors.append("data/exchange-rate.json is missing")
else:
    try:
        exchange_rate = json.loads(exchange_rate_path.read_text(encoding="utf-8"))
        required_rate_fields = {
            "baseCurrency",
            "quoteCurrency",
            "rate",
            "effectiveDate",
            "source",
            "sourceUrl",
            "sourceRates",
        }
        if not required_rate_fields.issubset(exchange_rate):
            errors.append("data/exchange-rate.json: required fields are missing")
        elif exchange_rate["baseCurrency"] != "USD" or exchange_rate["quoteCurrency"] != "KRW":
            errors.append("data/exchange-rate.json: expected USD/KRW currencies")
        elif exchange_rate["source"] != "European Central Bank":
            errors.append("data/exchange-rate.json: unexpected exchange-rate source")
        elif exchange_rate.get("locked") is not True:
            errors.append("data/exchange-rate.json: registration fee lock must stay enabled")
        else:
            usd = exchange_rate["sourceRates"]["USD"]
            krw = exchange_rate["sourceRates"]["KRW"]
            rate = exchange_rate["rate"]
            values = (usd, krw, rate)
            if not all(type(value) in (int, float) and math.isfinite(value) for value in values):
                errors.append("data/exchange-rate.json: exchange-rate values must be finite numbers")
            elif not (0.5 <= usd <= 2.5 and 500 <= krw <= 3000 and 500 <= rate <= 3000):
                errors.append("data/exchange-rate.json: exchange-rate values are outside safety bounds")
            elif not math.isclose(rate, krw / usd, rel_tol=1e-9):
                errors.append("data/exchange-rate.json: USD/KRW cross-rate is inconsistent")
    except (json.JSONDecodeError, KeyError, TypeError, ZeroDivisionError) as exc:
        errors.append(f"data/exchange-rate.json: invalid data ({exc})")

admin_entry = (ROOT / "admin" / "index.html").read_text(encoding="utf-8")
admin_url = "https://pbast10-admin.drygchung.workers.dev/"
retired_admin_host = "pbast10-admin.drygchung.chatgpt.site"
if admin_entry.count(admin_url) != 3:
    errors.append("admin/index.html must use the Cloudflare admin URL in all redirect fallbacks")
if retired_admin_host in admin_entry:
    errors.append("admin/index.html still references the retired ChatGPT Sites admin host")

for path in (ROOT / "google-apps-script").glob("*"):
    if path.is_file():
        content = path.read_text(encoding="utf-8")
        if "pbast10.org@gmail.com" in content:
            errors.append(f"{path.relative_to(ROOT)}: retired Gmail contact remains")
        if retired_admin_host in content:
            errors.append(f"{path.relative_to(ROOT)}: retired ChatGPT Sites admin host remains")

if errors:
    print("Site checks failed:")
    print("\n".join(f"- {error}" for error in errors))
    sys.exit(1)

print(f"Site checks passed for {len(HTML_FILES)} HTML pages.")
