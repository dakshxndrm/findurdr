"""Public website enricher extracting schema.org/Physician, OpenGraph, bios, degrees, and images."""

from __future__ import annotations

import ipaddress
import json
import re
import socket
from typing import Any
from urllib.parse import urljoin, urlparse
from urllib.robotparser import RobotFileParser

import httpx
from bs4 import BeautifulSoup


DEGREE_PATTERN = re.compile(
    r"\b(MBBS|MD|MS|DM|MCh|DNB|BDS|MDS|BAMS|BHMS|FRCS|MRCP|FACS|PhD)\b(?:\s*\([^)]+\)|\s+(?:Ortho|Orthopaedics|OBG|ENT|Medicine|Pediatrics|Dermatology|Cardiology|Endodontics|Ophthalmology|Psychiatry|Neurology|General\s+Surgery))?",
    re.IGNORECASE,
)
EXP_PATTERN = re.compile(r"(\d{1,2})\+?\s*(?:years?|yrs?)\s*(?:of)?\s*(?:experience|exp\b)", re.IGNORECASE)
FEE_PATTERN = re.compile(r"(?:₹|Rs\.?|INR)\s*(\d{2,4})", re.IGNORECASE)
TELEPHONE_TAG_PATTERN = re.compile(r"(?:\+91[\s-]?)?(?:0?744[\s-]?\d{6,7}|[6-9]\d{9})")
OPD_HOURS_TEXT_RE = re.compile(
    r"(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:\s*[-–to]+\s*(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun))?|Daily|Weekdays|OPD(?:\s*Timings?)?|Morning|Evening)\s*[:\-]?\s*\d{1,2}(?::\d{2})?\s*(?:AM|PM|am|pm)\s*(?:-|–|to)\s*\d{1,2}(?::\d{2})?\s*(?:AM|PM|am|pm)",
    re.IGNORECASE,
)
KOTA_ADDRESS_RE = re.compile(
    r"([^.\n;]{8,120}?(?:Talwandi|Vigyan\s+Nagar|Dadabari|Mahaveer\s+Nagar|Kunhari|Gumanpura|Nayapura|Rampura|Borkhera|Rangbari|Shrinath\s+Puram|Srinathpuram|Rajeev\s+Gandhi\s+Nagar|Rajiv\s+Gandhi\s+Nagar|Jawahar\s+Nagar|Indra\s+Vihar|Indira\s+Vihar|Chhawani|Aerodrome\s+Circle|Jhalawar\s+Road|Station\s+Road|Keshavpura|Vallabh\s+Nagar|Kaithunipol|Kaitthunipole|Bhimganj\s+Mandi|Subhash\s+Nagar|R\.?K\.?\s*Puram|Anantpura|Basant\s+Vihar|Bajrang\s+Nagar|Baran\s+Road|324\d{3})[^.\n;]{0,65})",
    re.IGNORECASE,
)
CLINIC_AFFIL_RE = re.compile(
    r"\b([A-Z][A-Za-z0-9&.\s]{2,45}?\s+(?:Hospital|Clinic|Medical\s+Cent(?:re|er)|Healthcare|Nursing\s+Home|Eye\s+Cent(?:re|er)|Dental\s+Care|Heart\s+Institute))\b"
)
EMAIL_RE = re.compile(r"\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b")
_SPAM_EMAIL_DOMAINS = (
    "example.com",
    "wixpress.com",
    "sentry.io",
    "hexahealth.com",
    "mymedisage.com",
    "hidoc.co",
    "docplexus.com",
    "eclinicpro.com",
    "doctar.in",
    "medsynapse.app",
    "bookmyhealthcare.com",
    "noqonline.in",
    "doctorsdetails.com",
)
_MAP_COORD_RE = re.compile(r"(?:@|q=|ll=)(2[4-6]\.\d{3,7}),\s*(7[4-7]\.\d{3,7})")


_DIR_BOILERPLATE_CLINIC_RE = re.compile(
    r"\b(eclinicpro|mymedisage|hidoc|docplexus|hexahealth|medsynapse|doctar|noqonline|bookmyhealthcare|docindia|doctube|meddco|asklaila|kotadekho|thedoctorsdirectory|jaipurmedicaldirectory|top\s+best\s+doctors?|best\s+top\s+doctors?|near\s+me|register\s+your\s+clinic|contact\s+support|online\s+ratings|searches\s+leading|profile\s+is\s+compiled|medical\s+directory|specialists?\s+top|best\s+doctors\s+in\s+kota|best\s+clinic|medical\s+clinic|premium\s+hospital|public\s+health\s+administration|education\s+and\s+training|geetanjali\s+medical|dharamshila)\b",
    re.IGNORECASE,
)


def clean_clinic_name(raw_name: str | None) -> str | None:
    """Strip role prefixes / directory boilerplate from extracted clinic/hospital names."""
    if not raw_name:
        return None
    s = re.sub(r"\s+", " ", raw_name).strip(" ,.-|:")
    # Keep only text after sentence breaks if period appears mid-string (e.g. 'Rajasthan. Khandelwal Hospital')
    if ". " in s and not re.match(r"^(?:Dr|St|S\.N|R\.K|M\.B\.S)\.", s, re.IGNORECASE):
        s = s.split(". ")[-1].strip()
    # Strip sentence/title prefixes preceding the clinic/hospital
    s = re.sub(
        r"^.*?\b(?:associated\s+with|working\s+(?:as\s+\w+\s+)?(?:in|at)|currently\s+practicing\s+at|practis(?:e|ing)\s+at|practices?\s+at|doctors?\s+at|consultant\s+(?:at|in|physician)|director\s*(?:&|\band\b)?\s*(?:senior\s+)?\w*|specialists?\s+(?:at|in))\s+",
        "",
        s,
        flags=re.IGNORECASE,
    )
    # Strip degree-only, numeric/PIN, or Hinglish sentence prefixes before Clinic/Hospital
    s = re.sub(r"^(?:(?:MBBS|MD|MS|DM|MCh|DGO|DNB|BDS|MDS|BAMS|BHMS|MSCCFT|Kota|Rajasthan)\b[.,\s]*)+", "", s, flags=re.IGNORECASE)
    s = re.sub(r"^.*?\b(?:hain\s+aur\b[^A-Z]*|me\s+)", "", s, flags=re.IGNORECASE) if re.search(r"\b(?:hain\s+aur|talwandi\s+ke)\b|\b[A-Z]\s+me\s+", s, re.IGNORECASE) else s
    if re.match(r"^\d{3,}\s+(?:clinic|hospital)\b", s, re.IGNORECASE):
        return None
    s = re.sub(r"\s+dot\s+com\b", "", s, flags=re.IGNORECASE)
    s = re.sub(r",\s*(?:Talwandi|Dadabari|Vigyan\s+Nagar|Kota|Rajasthan).*$", "", s, flags=re.IGNORECASE).strip(" ,.-|:")
    if len(s) < 5 or _DIR_BOILERPLATE_CLINIC_RE.search(s):
        return None
    if re.fullmatch(r"(?:clinic|hospital|centre|center|healthcare)", s, re.IGNORECASE):
        return None
    return s[:100]


def _clean_address_text(raw_addr: str) -> str:
    s = re.sub(r"\s+", " ", raw_addr).strip(" ,;:-")
    # Trim noisy web chrome before "Address" / "Contact Us" / review badges
    s = re.sub(r"^.*?\b(?:Our\s+Address|Facility\s+details\s+Address|Address|Visit\s+Us|CONTACT\s+US)\s*[:\-]?\s*", "", s, flags=re.IGNORECASE)
    s = re.sub(r"^\d+(?:\.\d)?\s*\(\s*[\d,]+\s*\)\s*Google\s+Maps.*?(?:Address|Location)\s*", "", s, flags=re.IGNORECASE)
    s = re.sub(r"^[\d.]+\s+[\d,]+\s+reviews\s*", "", s, flags=re.IGNORECASE)
    s = re.sub(
        r"^[A-Za-z.\s]{2,45}?\s+is\s+Available\s+at\s+",
        "",
        s,
        flags=re.IGNORECASE,
    )
    s = re.sub(
        r"^(?:Book\s+an\s+appointment|Find\s+a\s+doctor|Join\s+Newsletters?|Overview|Departments|Home|Location|OPD\s*:?|Clinic\s+Address\s*:?|com\s+)\s+",
        "",
        s,
        flags=re.IGNORECASE,
    )
    s = re.sub(r"\s+(?:Join\s+Newsletters?|Overview|Departments|Read\s+More|Get\s+Directions|\d+%\s+Feedback).*$", "", s, flags=re.IGNORECASE)
    return s.strip(" ,;:-")


def _scope_text_to_doctor(clean_text: str, doctor_name: str | None) -> str:
    """When a page lists >= 2 doctors, isolate only the slice belonging to `doctor_name`."""
    if not doctor_name:
        return clean_text
    if len(re.findall(r"\bDr\.?\s+[A-Z]", clean_text)) < 2:
        return clean_text
    tokens = [t.lower() for t in re.sub(r"[^a-zA-Z\s]", " ", doctor_name).split() if t.lower() != "dr" and len(t) >= 3]
    if not tokens:
        return clean_text
    surname = tokens[-1]
    low = clean_text.lower()
    idx = low.find(surname)
    if idx < 0:
        return clean_text
    start = max(0, idx - 40)
    tail = clean_text[idx + len(surname) + 10 : min(len(clean_text), idx + 900)]
    next_dr = re.search(r"\bDr\.?\s+[A-Z]", tail)
    end = (idx + len(surname) + 10 + next_dr.start()) if next_dr else min(len(clean_text), idx + 900)
    return clean_text[start:end]


def extract_metadata_from_html(html: str, base_url: str, *, doctor_name: str | None = None) -> dict[str, Any]:
    """
    Pure HTML parser extracting structured physician/clinic metadata, degrees,
    OPD schedules, booking links, email, geo coords, bio summary, and public images.
    """
    soup = BeautifulSoup(html, "html.parser")
    text = soup.get_text(" ", strip=True)

    result: dict[str, Any] = {
        "qualifications": None,
        "yearsExperience": None,
        "consultationFee": None,
        "bio": None,
        "bookingUrl": None,
        "phone": None,
        "email": None,
        "address": None,
        "clinicName": None,
        "lat": None,
        "lng": None,
        "mentionsKota": ("kota" in text.lower() or "3240" in text),
        "telehealthAvailable": False,
        "images": [],
        "subSpecialties": [],
        "openingHours": [],
    }

    # 1. JSON-LD (schema.org/Physician, MedicalClinic, Hospital, Person)
    for script in soup.find_all("script", attrs={"type": "application/ld+json"}):
        raw = script.string or script.get_text()
        if not raw:
            continue
        try:
            payload = json.loads(raw)
        except Exception:
            continue

        items = payload if isinstance(payload, list) else [payload]
        for item in items:
            if not isinstance(item, dict):
                continue
            item_type = str(item.get("@type", "")).lower()
            if any(k in item_type for k in ("physician", "medicalclinic", "hospital", "person", "localbusiness")):
                if item.get("description") and not result["bio"]:
                    result["bio"] = str(item["description"]).strip()[:500]
                if item.get("medicalSpecialty"):
                    specs = item["medicalSpecialty"]
                    if isinstance(specs, list):
                        result["subSpecialties"].extend(str(s) for s in specs if s)
                    else:
                        result["subSpecialties"].append(str(specs))
                if item.get("openingHours"):
                    hrs = item["openingHours"]
                    if isinstance(hrs, list):
                        result["openingHours"].extend(str(h) for h in hrs)
                    else:
                        result["openingHours"].append(str(hrs))
                if item.get("telephone") and not result["phone"]:
                    m_tel = TELEPHONE_TAG_PATTERN.search(str(item["telephone"]))
                    if m_tel:
                        result["phone"] = m_tel.group(0).strip()
                addr_val = item.get("address")
                if isinstance(addr_val, dict) and not result["address"]:
                    parts = [
                        str(addr_val.get(k) or "").strip()
                        for k in ("streetAddress", "addressLocality", "addressRegion", "postalCode")
                    ]
                    joined_addr = ", ".join(p for p in parts if p)
                    if len(joined_addr) >= 8:
                        result["address"] = joined_addr[:220]
                elif isinstance(addr_val, str) and len(addr_val.strip()) >= 8 and not result["address"]:
                    result["address"] = addr_val.strip()[:220]
                for org_key in ("worksFor", "affiliation", "parentOrganization"):
                    org_val = item.get(org_key)
                    if isinstance(org_val, dict) and org_val.get("name") and not result["clinicName"]:
                        result["clinicName"] = str(org_val["name"]).strip()[:100]
                        break
                if ("medicalclinic" in item_type or "hospital" in item_type) and item.get("name") and not result["clinicName"]:
                    result["clinicName"] = str(item["name"]).strip()[:100]
                geo_val = item.get("geo")
                if isinstance(geo_val, dict) and result["lat"] is None:
                    try:
                        glat = float(geo_val.get("latitude"))  # type: ignore[arg-type]
                        glng = float(geo_val.get("longitude"))  # type: ignore[arg-type]
                        if 24.0 <= glat <= 26.5 and 74.0 <= glng <= 77.5:
                            result["lat"] = glat
                            result["lng"] = glng
                    except (TypeError, ValueError):
                        pass
                if item.get("email") and not result["email"]:
                    em = str(item["email"]).strip().lower()
                    if "@" in em and not any(bad in em for bad in _SPAM_EMAIL_DOMAINS) and not em.startswith("noreply"):
                        result["email"] = em
                img = item.get("image")
                if isinstance(img, str) and img:
                    result["images"].append({
                        "url": urljoin(base_url, img),
                        "source": "schema_org",
                        "caption": "Verified on website schema.org",
                    })
                elif isinstance(img, dict) and img.get("url"):
                    result["images"].append({
                        "url": urljoin(base_url, str(img["url"])),
                        "source": "schema_org",
                        "caption": "Verified on website schema.org",
                    })

    # 2. OpenGraph tags
    og_desc = soup.find("meta", property="og:description") or soup.find("meta", attrs={"name": "description"})
    if og_desc and og_desc.get("content") and not result["bio"]:
        result["bio"] = str(og_desc["content"]).strip()[:500]

    og_img = soup.find("meta", property="og:image")
    if og_img and og_img.get("content"):
        result["images"].append({
            "url": urljoin(base_url, str(og_img["content"])),
            "source": "website_og",
            "caption": "Public website preview image",
        })

    # 3. Degrees, experience, fees from main content text (strip nav/footer/select/aside boilerplate)
    content_soup = BeautifulSoup(html, "html.parser")
    for tag in content_soup.find_all(["script", "style", "noscript", "nav", "footer", "header", "aside", "select", "form"]):
        tag.decompose()
    main_el = content_soup.find("main") or content_soup.find("article") or content_soup
    clean_text = main_el.get_text(" ", strip=True) or text
    scoped_text = _scope_text_to_doctor(clean_text, doctor_name)

    degrees = []
    for m in DEGREE_PATTERN.finditer(scoped_text):
        token = m.group(0).strip()
        if token.upper() not in [d.upper() for d in degrees]:
            degrees.append(token)
    if degrees:
        result["qualifications"] = ", ".join(degrees[:5])

    exp_m = EXP_PATTERN.search(scoped_text)
    if exp_m:
        try:
            yrs = int(exp_m.group(1))
            if 1 <= yrs <= 65:
                result["yearsExperience"] = yrs
        except ValueError:
            pass

    fee_m = FEE_PATTERN.search(scoped_text)
    if fee_m:
        try:
            fee_val = int(fee_m.group(1))
            if 50 <= fee_val <= 9999:
                result["consultationFee"] = f"₹{fee_val}"
        except ValueError:
            pass

    # Explicit tel: links and clean text phones (for clinic/hospital pages)
    if not result["phone"]:
        for tel_a in soup.find_all("a", href=True):
            href = str(tel_a["href"]).strip()
            if href.lower().startswith("tel:"):
                m_tel = TELEPHONE_TAG_PATTERN.search(href)
                if m_tel:
                    result["phone"] = m_tel.group(0).strip()
                    break
    if not result["phone"]:
        m_phone = re.search(
            r"(?:OPD|Appointment|Clinic|Desk|Call|Reception|Helpline|Phone)\s*[:\-]?\s*((?:\+91[\s-]?)?(?:0?744[\s-]?\d{6,7}|[6-9]\d{9}))",
            clean_text,
            re.IGNORECASE,
        ) or re.search(r"(\+91[\s-]?(?:0?744[\s-]?\d{6,7}|744[\s-]?\d{6,7}))", clean_text)
        if m_phone:
            result["phone"] = m_phone.group(1).strip()

    # Address extraction from itemprop="address" or clean text containing Kota locality / PIN
    if not result["address"]:
        addr_el = content_soup.find(True, attrs={"itemprop": "address"})
        if addr_el:
            addr_txt = addr_el.get_text(" ", strip=True)
            if 10 <= len(addr_txt) <= 220:
                result["address"] = addr_txt
    if not result["address"]:
        m_addr = KOTA_ADDRESS_RE.search(scoped_text) or KOTA_ADDRESS_RE.search(clean_text)
        if m_addr:
            cand_addr = _clean_address_text(m_addr.group(1))
            if 10 <= len(cand_addr) <= 200 and "cookie" not in cand_addr.lower():
                result["address"] = cand_addr

    # Email extraction from mailto: or clean body text (excluding portal boilerplate)
    if not result["email"]:
        for mail_a in soup.find_all("a", href=True):
            href = str(mail_a["href"]).strip()
            if href.lower().startswith("mailto:"):
                em = href[7:].split("?", 1)[0].strip().lower()
                if "@" in em and not any(bad in em for bad in _SPAM_EMAIL_DOMAINS) and not em.startswith("noreply"):
                    result["email"] = em
                    break
    if not result["email"]:
        for m_em in EMAIL_RE.finditer(clean_text):
            em = m_em.group(1).strip().lower()
            if not any(bad in em for bad in _SPAM_EMAIL_DOMAINS) and not em.startswith("noreply"):
                result["email"] = em
                break

    # Map coordinates from embedded Google/OSM links when present
    if result["lat"] is None:
        m_geo = _MAP_COORD_RE.search(html)
        if m_geo:
            try:
                result["lat"] = float(m_geo.group(1))
                result["lng"] = float(m_geo.group(2))
            except ValueError:
                pass

    # Clinic / Hospital affiliation from structured text or title/site_name
    if result["clinicName"]:
        result["clinicName"] = clean_clinic_name(result["clinicName"])
    if not result["clinicName"]:
        og_site = soup.find("meta", property="og:site_name")
        if og_site and og_site.get("content"):
            site_name = str(og_site["content"]).strip()
            if any(k in site_name.lower() for k in ("hospital", "clinic", "centre", "center", "skinssence", "institute")):
                result["clinicName"] = clean_clinic_name(site_name)
    if not result["clinicName"]:
        m_aff = CLINIC_AFFIL_RE.search((result.get("bio") or "") + " " + scoped_text[:1200])
        if m_aff:
            result["clinicName"] = clean_clinic_name(m_aff.group(1))

    # Visible OPD hours in doctor-scoped body text when JSON-LD didn't provide them
    if not result["openingHours"]:
        found_hrs = OPD_HOURS_TEXT_RE.findall(scoped_text)
        if found_hrs:
            result["openingHours"] = [re.sub(r"\s+", " ", h).strip() for h in found_hrs[:4]]

    # Telehealth / online consultation flag
    if re.search(r"\b(?:online|video|tele)[\s-]?(?:consultation|consult|appointment|opd)\b", clean_text, re.IGNORECASE):
        result["telehealthAvailable"] = True

    # 4. Appointment / booking links
    for a in soup.find_all("a", href=True):
        anchor_text = a.get_text(" ", strip=True).lower()
        if any(k in anchor_text for k in ("book appointment", "book opd", "schedule visit", "appointment")):
            result["bookingUrl"] = urljoin(base_url, str(a["href"]))
            break

    # 5. Deduplicate image URLs and drop obvious icons/SVGs
    deduped_imgs = []
    seen_urls: set[str] = set()
    for img in result["images"]:
        u = img["url"]
        lower = u.lower()
        if u in seen_urls or lower.endswith(".svg") or "favicon" in lower or "logo" in lower:
            continue
        seen_urls.add(u)
        deduped_imgs.append(img)
    result["images"] = deduped_imgs[:4]

    return result


def is_safe_public_url(url: str) -> bool:
    """Reject non-HTTP schemes and private/loopback/link-local/internal IP targets (SSRF guard)."""
    try:
        parsed = urlparse(url)
    except Exception:
        return False
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False
    host = parsed.hostname.strip().lower().rstrip(".")
    if host in ("localhost", "localhost.localdomain") or host.endswith((".local", ".internal")):
        return False
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError:
        return False
    if not infos:
        return False
    for _, _, _, _, sockaddr in infos:
        ip_str = str(sockaddr[0]).split("%", 1)[0]
        try:
            ip = ipaddress.ip_address(ip_str)
        except ValueError:
            return False
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        if not ip.is_global or ip.is_multicast:
            return False
    return True


async def _is_allowed_by_robots(client: httpx.AsyncClient, url: str) -> bool:
    if not is_safe_public_url(url):
        return False
    parsed = urlparse(url)
    robots_url = f"{parsed.scheme}://{parsed.netloc}/robots.txt"
    try:
        resp = await client.get(robots_url, timeout=4.0)
        if resp.status_code != 200:
            return True
        rp = RobotFileParser()
        rp.parse(resp.text.splitlines())
        return rp.can_fetch("FindUrDrBot", url)
    except Exception:
        return True


async def enrich_from_public_website(url: str, *, doctor_name: str | None = None) -> dict[str, Any] | None:
    """Fetch a public doctor/clinic website politely and extract metadata."""
    if not is_safe_public_url(url):
        return None
    headers = {"User-Agent": "FindUrDrBot/1.0 (+https://findurdr.local; public-directory-index)"}
    async with httpx.AsyncClient(timeout=8.0, follow_redirects=False) as client:
        if not await _is_allowed_by_robots(client, url):
            return None
        current_url = url
        try:
            for _ in range(4):
                if not is_safe_public_url(current_url):
                    return None
                resp = await client.get(current_url, headers=headers)
                if resp.status_code in (301, 302, 303, 307, 308):
                    location = resp.headers.get("location")
                    if not location:
                        return None
                    current_url = urljoin(current_url, location)
                    continue
                if resp.status_code != 200 or "text/html" not in resp.headers.get("content-type", ""):
                    return None
                meta = extract_metadata_from_html(resp.text, str(resp.url), doctor_name=doctor_name)
                meta["verifiedUrl"] = str(resp.url)
                return meta
            return None
        except Exception:
            return None
