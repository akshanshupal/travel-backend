/**
 * Shared, brand-aware HTML email layout for the Photography module.
 * Every photography mail (booking, crew assignment, estimate, payment receipt)
 * is built with these helpers so clients and crew get one consistent look.
 */

const INR = (value) => `&#8377;${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const escapeHtml = (value) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/\n/g, "<br/>");

const formatDate = (value) => {
    if (!value) return "N/A";
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return escapeHtml(value);
    return `${String(date.getDate()).padStart(2, "0")}-${date.toLocaleString("en-US", { month: "short" })}-${date.getFullYear()}`;
};

const formatDateTime = (value) => {
    if (!value) return "N/A";
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return escapeHtml(value);
    const time = date.toLocaleString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
    return `${formatDate(date)} ${time}`;
};

const formatTime12h = (value) => {
    const raw = String(value || "").trim();
    if (!raw) return "";
    const match = raw.match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return escapeHtml(raw);
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    const suffix = hours >= 12 ? "PM" : "AM";
    const displayHours = hours % 12 === 0 ? 12 : hours % 12;
    return `${displayHours}:${String(minutes).padStart(2, "0")} ${suffix}`;
};

const formatTiming = (event) => {
    const start = formatTime12h(event?.startTime || event?.timing || event?.time);
    if (!start) return "N/A";
    const totalMinutes = toInt(event?.durationHours) * 60 + toInt(event?.durationMinutes);
    if (!totalMinutes) return start;
    const [h, m] = String(event?.startTime || event?.timing || event?.time).split(":").map((part) => Number(part));
    const end = new Date();
    end.setHours(h, m + totalMinutes, 0, 0);
    const endLabel = `${end.getHours() % 12 === 0 ? 12 : end.getHours() % 12}:${String(end.getMinutes()).padStart(2, "0")} ${end.getHours() >= 12 ? "PM" : "AM"}`;
    return `${start} - ${endLabel}`;
};

const toInt = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
};

const durationLabel = (hours, minutes) => {
    const h = toInt(hours);
    const m = toInt(minutes);
    const parts = [];
    if (h) parts.push(`${h} hr${h > 1 ? "s" : ""}`);
    if (m) parts.push(`${m} min${m > 1 ? "s" : ""}`);
    return parts.join(" ") || "-";
};

const resolveCompany = (ctx, companyConfig) => {
    const active = ctx?.session?.activeCompany || {};
    const config = companyConfig && typeof companyConfig === "object" ? companyConfig : {};
    const nested = config.company && typeof config.company === "object" ? config.company : {};
    return {
        name: String(active.name || nested.name || config.name || "Capturing Moments"),
        logo: String(config.logo || active.logo || ""),
        address: String(config.address || active.address || ""),
        email: String(config.email || active.email || ""),
        phone: String(config.phone || active.phone || active.mobile || ""),
        website: String(config.website || active.website || ""),
    };
};

/**
 * Global company config — the fallback when no photography details are saved.
 */
const loadCompanyConfig = async (ctx) => {
    try {
        const [companyConfig] = await CompanyconfigService.find(ctx, {}, { populate: ["company"], pagination: { limit: 1 }, select: ["company", "address", "logo", "email", "phone", "website"] });
        return companyConfig || {};
    } catch (error) {
        sails.log.warn("Photography mail: company config unavailable", error);
        return {};
    }
};

/**
 * Photography brand details, edited under Photography → More → Company Info.
 * Kept separate from the global company config so photography mail can carry its
 * own name, GST, logo, address and location.
 */
const loadPhotographyCompanyInfo = async (ctx) => {
    try {
        const company = ctx?.session?.activeCompany?.id;
        if (!company) return null;
        const record = await PhotographyCompanyInfo.findOne({ where: { company, isDeleted: { "!=": true } } });
        return record || null;
    } catch (error) {
        sails.log.warn("Photography mail: photography company info unavailable", error);
        return null;
    }
};

/** Photography's own brand name — never the travel brand. */
const PHOTOGRAPHY_BRAND_NAME = "Capturing Moments";

/**
 * Company block for photography mail.
 *
 * Photography-specific details win where they are filled in. The name falls back to
 * "Capturing Moments" (not the travel brand), so photography mail never presents
 * itself as Urban Yatras.
 */
const resolvePhotographyCompany = async (ctx) => {
    const [globalConfig, photography] = await Promise.all([loadCompanyConfig(ctx), loadPhotographyCompanyInfo(ctx)]);
    const base = resolveCompany(ctx, globalConfig);
    const info = photography || {};
    const pick = (value, fallback) => {
        const text = String(value ?? "").trim();
        return text || fallback;
    };
    return {
        ...base,
        name: pick(info.name, PHOTOGRAPHY_BRAND_NAME),
        logo: pick(info.logo, base.logo),
        favicon: pick(info.favicon, ""),
        address: pick(info.address, base.address),
        location: pick(info.location, ""),
        gst: pick(info.gst, ""),
        email: base.email,
        phone: base.phone,
        website: base.website,
    };
};

const cell = (label, value, opts = {}) =>
    `<td width="${opts.width || "50%"}" style="padding:6px 12px 6px 0;vertical-align:top;">
        <div style="font-size:11px;line-height:16px;color:#6b7280;text-transform:uppercase;letter-spacing:0.04em;">${escapeHtml(label)}</div>
        <div style="font-size:14px;line-height:20px;color:#111827;font-weight:600;">${value}</div>
    </td>`;

const infoGrid = (pairs, columns = 2) => {
    const rows = [];
    for (let index = 0; index < pairs.length; index += columns) {
        const slice = pairs.slice(index, index + columns);
        const cells = slice.map(([label, value]) => cell(label, value, { width: `${Math.floor(100 / columns)}%` })).join("");
        const pad = Array.from({ length: columns - slice.length }).map(() => `<td width="${Math.floor(100 / columns)}%"></td>`).join("");
        rows.push(`<tr>${cells}${pad}</tr>`);
    }
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:8px 0 4px 0;">${rows.join("")}</table>`;
};

const keyValueTable = (rows) => {
    const body = rows
        .filter(([, value]) => value !== undefined && value !== null && value !== "")
        .map(
            ([label, value]) =>
                `<tr>
                    <td style="padding:8px 10px;border:1px solid #e5e7eb;font-size:13px;color:#6b7280;width:42%;">${escapeHtml(label)}</td>
                    <td style="padding:8px 10px;border:1px solid #e5e7eb;font-size:13px;color:#111827;font-weight:600;">${value}</td>
                </tr>`,
        )
        .join("");
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:12px 0;">${body}</table>`;
};

const dataTable = (columns, rows, emptyMessage = "No records") => {
    const head = columns
        .map(
            (column) =>
                `<th align="${column.align || "left"}" style="padding:10px;border:1px solid #e5e7eb;background:#f9fafb;font-size:11px;line-height:14px;color:#374151;text-transform:uppercase;letter-spacing:0.04em;text-align:${column.align || "left"};">${escapeHtml(column.label)}</th>`,
        )
        .join("");
    const body = rows.length
        ? rows
              .map(
                  (row) =>
                      `<tr>${row
                          .map(
                              (value, index) =>
                                  `<td align="${columns[index]?.align || "left"}" style="padding:10px;border:1px solid #e5e7eb;font-size:13px;line-height:18px;color:#111827;text-align:${columns[index]?.align || "left"};${columns[index]?.bold ? "font-weight:600;" : ""}">${value}</td>`,
                          )
                          .join("")}</tr>`,
              )
              .join("")
        : `<tr><td colspan="${columns.length}" style="padding:12px;border:1px solid #e5e7eb;font-size:13px;color:#6b7280;text-align:center;">${escapeHtml(emptyMessage)}</td></tr>`;
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:12px 0;">
        <thead><tr>${head}</tr></thead>
        <tbody>${body}</tbody>
    </table>`;
};

const totalsTable = (rows) => {
    const body = rows
        .map(
            ([label, value, emphasis]) =>
                `<tr>
                    <td style="padding:6px 10px;font-size:13px;${emphasis ? "font-weight:700;color:#111827;" : "color:#6b7280;"}text-align:right;">${escapeHtml(label)}</td>
                    <td style="padding:6px 10px;font-size:13px;${emphasis ? "font-weight:700;color:#111827;font-size:15px;" : "color:#111827;font-weight:600;"}text-align:right;white-space:nowrap;">${value}</td>
                </tr>`,
        )
        .join("");
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:8px 0 4px 0;">
        <tbody>${body}</tbody>
    </table>`;
};

const sectionTitle = (title, subtitle = "") =>
    `<div style="margin:22px 0 8px 0;">
        <div style="font-size:13px;line-height:18px;font-weight:700;color:#111827;letter-spacing:0.06em;text-transform:uppercase;">${escapeHtml(title)}</div>
        ${subtitle ? `<div style="font-size:12px;line-height:17px;color:#6b7280;margin-top:2px;">${escapeHtml(subtitle)}</div>` : ""}
    </div>`;

const crewChips = (roles) => {
    const list = Array.isArray(roles) ? roles : [];
    if (!list.length) return '<span style="color:#9ca3af;">-</span>';
    return list
        .map((role) => `<span style="display:inline-block;padding:2px 8px;border-radius:999px;background:#eef2ff;color:#4338ca;font-size:11px;font-weight:600;text-transform:capitalize;">${escapeHtml(role)}</span>`)
        .join(" ");
};

const footerLine = (company) =>
    [
        company.address ? escapeHtml(company.address) : "",
        [company.email ? `Email: ${escapeHtml(company.email)}` : "", company.phone ? `Phone: ${escapeHtml(company.phone)}` : ""].filter(Boolean).join(" &nbsp;|&nbsp; "),
        company.website ? escapeHtml(company.website) : "",
    ]
        .filter(Boolean)
        .map((line) => `<div style="font-size:12px;line-height:18px;color:#6b7280;">${line}</div>`)
        .join("");

const paragraph = (text, opts = {}) => `<p style="margin:0 0 12px 0;font-size:14px;line-height:21px;color:${opts.muted ? "#6b7280" : "#374151"};">${escapeHtml(text)}</p>`;

/** Brand logo shown at the top of every photography e-mail. */
const PHOTOGRAPHY_LOGO_URL = "https://travelimg.b-cdn.net/urbanYatras/Capturing_Logo.png";

const mailShell = ({ company, title, kicker, preheader = "", body }) => {
    const year = new Date().getFullYear();
    // Prefer a configured company logo, otherwise use the photography brand mark.
    const logoUrl = company.logo || PHOTOGRAPHY_LOGO_URL;
    return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="x-apple-disable-message-reformatting" />
    <title>${escapeHtml(title)}</title>
    ${preheader ? `<style>/* preheader */ .preheader{display:none!important;visibility:hidden;opacity:0;height:0;width:0;overflow:hidden;mso-hide:all;}</style>` : ""}
</head>
<body style="margin:0;padding:0;background-color:#f3f4f6;-webkit-text-size-adjust:100%;">
    ${preheader ? `<div class="preheader" style="display:none!important;visibility:hidden;opacity:0;height:0;width:0;overflow:hidden;mso-hide:all;">${escapeHtml(preheader)}</div>` : ""}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f3f4f6;">
        <tr>
            <td align="center" style="padding:24px 12px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;">
                    <!-- Header -->
                    <tr>
                        <td style="background-color:#111827;border-radius:12px 12px 0 0;padding:22px 28px;">
                            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                                <tr>
                                    <td align="left" style="padding:0;">
                                        <img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(company.name)}" width="132" style="display:block;width:132px;max-width:132px;height:auto;border:0;outline:none;text-decoration:none;margin:0 0 10px 0;" />
                                        <div style="font-size:22px;line-height:26px;font-weight:800;color:#ffffff;letter-spacing:-0.01em;">${escapeHtml(company.name)}</div>
                                        ${kicker ? `<div style="font-size:11px;line-height:16px;color:#9ca3af;text-transform:uppercase;letter-spacing:0.12em;margin-top:4px;">${escapeHtml(kicker)}</div>` : ""}
                                    </td>
                                    <td align="right" style="padding:0;">
                                        <div style="font-size:18px;line-height:22px;font-weight:700;color:#ffffff;">${escapeHtml(title)}</div>
                                        ${company.email ? `<div style="font-size:12px;line-height:16px;color:#d1d5db;margin-top:2px;">${escapeHtml(company.email)}</div>` : ""}
                                    </td>
                                </tr>
                            </table>
                        </td>
                    </tr>
                    <!-- Body -->
                    <tr>
                        <td style="background-color:#ffffff;padding:28px;">
                            ${body}
                        </td>
                    </tr>
                    <!-- Footer -->
                    <tr>
                        <td style="background-color:#f9fafb;border-radius:0 0 12px 12px;padding:20px 28px;border-top:1px solid #e5e7eb;">
                            ${footerLine(company)}
                            <div style="font-size:11px;line-height:16px;color:#9ca3af;margin-top:10px;">This is a system generated e-mail. &copy; ${year} ${escapeHtml(company.name)}. All rights reserved.</div>
                        </td>
                    </tr>
                </table>
            </td>
        </tr>
    </table>
</body>
</html>`;
};

module.exports = {
    INR,
    escapeHtml,
    formatDate,
    formatDateTime,
    formatTime12h,
    formatTiming,
    durationLabel,
    resolveCompany,
    resolvePhotographyCompany,
    loadCompanyConfig,
    infoGrid,
    keyValueTable,
    dataTable,
    totalsTable,
    sectionTitle,
    crewChips,
    paragraph,
    mailShell,
};
