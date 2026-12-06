const normalizePk = (value) => {
    if (value === null || value === undefined) return "";
    if (typeof value === "string") return value;
    if (typeof value === "number") return String(value);
    if (typeof value === "object") {
        if (typeof value.toHexString === "function") return value.toHexString();
        if (value._id) return normalizePk(value._id);
        if (value.id) return normalizePk(value.id);
    }
    return String(value);
};

const normalizeItems = (items) =>
    (Array.isArray(items) ? items : [])
        .map((item) => {
            const durationHours = Number(item?.durationHours || 0);
            const durationMinutes = Number(item?.durationMinutes || 0);
            const startTime = String(item?.startTime || "").trim();
            const legacyTiming = String(item?.timing || item?.time || "").trim();
            return {
                mainEventName: String(item?.mainEventName || "").trim(),
                eventDate: String(item?.eventDate || item?.date || "").trim(),
                startTime,
                timing: startTime || legacyTiming,
                durationHours: Number.isFinite(durationHours) ? Math.max(0, durationHours) : 0,
                durationMinutes: Number.isFinite(durationMinutes) ? Math.max(0, durationMinutes) : 0,
                duration: Number(item?.duration || 0),
                durationType: String(item?.durationType || "").trim(),
                address: String(item?.address || "").trim(),
                location: String(item?.location || "").trim(),
                deliverables: Array.isArray(item?.deliverables) ? item.deliverables : [],
                requirements: item?.requirements && typeof item.requirements === "object" ? item.requirements : {},
                packageCost: Number(item?.packageCost || 0),
            };
        })
        .filter((item) => item.mainEventName);

module.exports = {
    find: function (ctx, filter = {}, params = {}) {
        return new Promise(async (resolve, reject) => {
            const where = { ...filter };
            const company = normalizePk(ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
            if (company) where.company = company;
            if (!where.hasOwnProperty("isDeleted")) where.isDeleted = { "!=": true };

            const page = Number(params?.pagination?.page || 1) || 1;
            let limit = Number(params?.pagination?.limit || 10) || 10;
            if (String(params?.pagination?.limit || "").toLowerCase() === "all") limit = 0;

            const query = { where, sort: "createdAt DESC" };
            if (limit > 0) {
                query.skip = (page - 1) * limit;
                query.limit = limit;
            }

            try {
                const records = await PhotographyEstimate.find(query);
                const clientIds = [...new Set(records.map((item) => item.client).filter(Boolean))];
                const agentIds = [...new Set(records.map((item) => item.agent).filter(Boolean))];
                const bookingIds = [...new Set(records.map((item) => item.booking).filter(Boolean))];
                const [clients, agents, bookings] = await Promise.all([
                    clientIds.length ? PhotographyClient.find({ where: { id: clientIds } }) : [],
                    agentIds.length ? User.find({ where: { id: agentIds }, select: ["id", "name", "email", "mobile", "type"] }) : [],
                    bookingIds.length ? PhotographyBooking.find({ where: { id: bookingIds }, select: ["id", "bookingNumber"] }) : [],
                ]);
                const clientMap = clients.reduce((acc, item) => {
                    acc[item.id] = item;
                    return acc;
                }, {});
                const agentMap = agents.reduce((acc, item) => {
                    acc[item.id] = item;
                    return acc;
                }, {});
                const bookingMap = bookings.reduce((acc, item) => {
                    acc[item.id] = item;
                    return acc;
                }, {});

                const merged = records.map((record) => ({
                    ...record,
                    client: clientMap[String(record.client)] || record.client,
                    agent: agentMap[String(record.agent)] || record.agent,
                    booking: bookingMap[String(record.booking)] || record.booking,
                    items: Array.isArray(record.items) ? record.items : [],
                }));

                if (params.totalCount) {
                    const totalCount = await PhotographyEstimate.count(where);
                    return resolve({ data: merged, totalCount });
                }
                return resolve(merged);
            } catch (error) {
                return reject({ statusCode: 500, error });
            }
        });
    },

    create: function (ctx, data) {
        return new Promise(async (resolve, reject) => {
            const payload = { ...(data || {}) };
            const normalizedItems = normalizeItems(payload.items);
            delete payload.items;

            if (!payload.client) return reject({ statusCode: 400, error: { message: "Client is required!" } });
            if (!payload.estimateDate) return reject({ statusCode: 400, error: { message: "Estimate date is required!" } });
            payload.client = normalizePk(payload.client);
            const sessionUser = ctx?.session?.user || {};
            const sessionUserId = normalizePk(sessionUser?.id || sessionUser?._id);
            const sessionUserType = String(sessionUser?.type || "").toUpperCase();
            payload.agent = normalizePk(payload.agent);
            if (sessionUserType === "AGENT" && sessionUserId) payload.agent = sessionUserId;
            if (!payload.agent) return reject({ statusCode: 400, error: { message: "Agent is required!" } });
            const agentRecord = await User.findOne({ id: payload.agent, isDeleted: { "!=": true } });
            if (!agentRecord || String(agentRecord?.type || "").toUpperCase() !== "AGENT") {
                return reject({ statusCode: 400, error: { message: "Selected user is not a valid agent" } });
            }

            const company = normalizePk(ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
            payload.company = normalizePk(payload.company);
            if (!payload.company && company) payload.company = company;

            try {
                await sails.redis.setnx("photography:estimate:number:seq", 260000);
                const nextEstimateNumber = await sails.redis.incr("photography:estimate:number:seq");
                payload.estimateNumber = `EST_${String(nextEstimateNumber).padStart(6, "0")}`;
            } catch (error) {
                return reject({ statusCode: 500, error: { message: "Failed to generate estimate number", detail: error } });
            }

            const computedGrandTotal = normalizedItems.reduce((sum, item) => sum + Number(item.packageCost || 0), 0);
            const computedGst = Number(payload.gst || 0);
            payload.gst = Number.isFinite(computedGst) ? computedGst : 0;
            payload.grandTotal = Number(payload.grandTotal ?? computedGrandTotal + payload.gst);
            payload.showBreakup = payload.showBreakup !== false;
            payload.items = normalizedItems;

            try {
                const estimate = await PhotographyEstimate.create(payload).fetch();
                return resolve({ data: estimate });
            } catch (error) {
                return reject({ statusCode: 500, error });
            }
        });
    },

    findOne: function (ctx, id) {
        return new Promise(async (resolve, reject) => {
            const where = { id, isDeleted: { "!=": true } };
            const company = normalizePk(ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
            if (company) where.company = company;
            try {
                const record = await PhotographyEstimate.findOne(where);
                if (!record) return reject({ statusCode: 404, error: { message: "Estimate not found" } });
                const [client, agent, booking] = await Promise.all([
                    PhotographyClient.findOne({ id: record.client }),
                    record?.agent ? User.findOne({ where: { id: record.agent }, select: ["id", "name", "email", "mobile", "type"] }) : null,
                    record?.booking ? PhotographyBooking.findOne({ where: { id: record.booking, isDeleted: { "!=": true } }, select: ["id", "bookingNumber"] }) : null,
                ]);
                return resolve({
                    data: {
                        ...record,
                        client,
                        agent,
                        booking,
                        items: Array.isArray(record.items) ? record.items : [],
                    },
                });
            } catch (error) {
                return reject({ statusCode: 500, error });
            }
        });
    },

    updateOne: function (ctx, id, data) {
        return new Promise(async (resolve, reject) => {
            const payload = { ...(data || {}) };
            delete payload.estimateNumber;

            const where = { id, isDeleted: { "!=": true } };
            const company = normalizePk(ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
            if (company) where.company = company;

            if (payload.client) payload.client = normalizePk(payload.client);
            if (payload.company) payload.company = normalizePk(payload.company);
            if (payload.agent) payload.agent = normalizePk(payload.agent);

            try {
                const hasItems = payload.hasOwnProperty("items");
                const normalizedItems = hasItems ? normalizeItems(payload.items) : [];
                delete payload.items;

                const existing = await PhotographyEstimate.findOne(where);
                if (!existing) return reject({ statusCode: 404, error: { message: "Estimate not found" } });

                const effectiveItems = hasItems ? normalizedItems : normalizeItems(existing.items);
                const hasGst = payload.hasOwnProperty("gst");
                const gst = hasGst ? Number(payload.gst || 0) : Number(existing.gst || 0);
                payload.gst = Number.isFinite(gst) ? gst : 0;
                if (!payload.hasOwnProperty("grandTotal")) {
                    const computedGrandTotal = effectiveItems.reduce((sum, item) => sum + Number(item.packageCost || 0), 0);
                    payload.grandTotal = Number(payload.grandTotal ?? computedGrandTotal + payload.gst);
                } else {
                    payload.grandTotal = Number(payload.grandTotal);
                }
                if (payload.hasOwnProperty("showBreakup")) payload.showBreakup = payload.showBreakup !== false;
                if (hasItems) payload.items = normalizedItems;

                const updated = await PhotographyEstimate.updateOne(where).set(payload);
                if (!updated) return reject({ statusCode: 404, error: { message: "Estimate not found" } });
                return resolve({ data: updated });
            } catch (error) {
                return reject({ statusCode: 500, error });
            }
        });
    },

    sendEstimateMail: function (ctx, id, bodyData = {}) {
        return new Promise(async (resolve, reject) => {
            try {
                const { data: estimate } = await this.findOne(ctx, id);
                if (!estimate) return reject({ statusCode: 404, error: { message: "Estimate not found" } });

                const email = String(bodyData.email || estimate.client?.email || "").trim();
                if (!email) return reject({ statusCode: 400, error: { message: "Email is required" } });

                const [mailerData] = await MailerService.find(ctx, { emailFunction: "sendPhotographyEstimateMail", status: true });
                if (!mailerData) {
                    return reject({ statusCode: 400, error: { message: "sendPhotographyEstimateMail mailer not configured. Add it in Settings -> Mailer." } });
                }

                const formatDate = (value) => {
                    if (!value) return "N/A";
                    const date = new Date(value);
                    if (Number.isNaN(date.getTime())) return String(value);
                    return `${String(date.getDate()).padStart(2, "0")}-${date.toLocaleString("en-US", { month: "short" })}-${date.getFullYear()}`;
                };
                const escapeHtml = (value) =>
                    String(value || "")
                        .replace(/&/g, "&amp;")
                        .replace(/</g, "&lt;")
                        .replace(/>/g, "&gt;");

                const formatTiming = (item) => {
                    const startTime = String(item?.startTime || item?.timing || "").trim();
                    if (!startTime) return "N/A";
                    if (!/^\d{2}:\d{2}$/.test(startTime)) return startTime;
                    const [hours, minutes] = startTime.split(":").map(Number);
                    const suffix = hours >= 12 ? "PM" : "AM";
                    const displayHours = hours % 12 === 0 ? 12 : hours % 12;
                    return `${displayHours}:${String(minutes).padStart(2, "0")} ${suffix}`;
                };

                const showBreakup = bodyData.hasOwnProperty("showBreakup") ? bodyData.showBreakup !== false : estimate.showBreakup !== false;

                const eventRows = (Array.isArray(estimate.items) ? estimate.items : [])
                    .map((item) => {
                        const deliverables = (Array.isArray(item.deliverables) ? item.deliverables : [])
                            .map((entry) => escapeHtml(entry))
                            .join(", ");
                        const requirements = item.requirements || {};
                        const reqSummary = Object.keys(requirements)
                            .filter((role) => Number(requirements[role]) > 0)
                            .map((role) => `${role}: ${Number(requirements[role])}`)
                            .join(", ");
                        return `<tr>
                            <td style="padding:8px;border:1px solid #ddd;">${escapeHtml(item.mainEventName)}</td>
                            <td style="padding:8px;border:1px solid #ddd;">${escapeHtml(formatDate(item.eventDate))}</td>
                            <td style="padding:8px;border:1px solid #ddd;">${escapeHtml(formatTiming(item))}</td>
                            <td style="padding:8px;border:1px solid #ddd;">${deliverables || "-"}</td>
                            <td style="padding:8px;border:1px solid #ddd;">${reqSummary || "-"}</td>
                            ${showBreakup ? `<td style="padding:8px;border:1px solid #ddd;">&#8377;${Number(item.packageCost || 0).toFixed(2)}</td>` : ""}
                        </tr>`;
                    })
                    .join("");

                const baseTotal = estimate.items.reduce((sum, item) => sum + Number(item.packageCost || 0), 0);
                const subject = String(bodyData.subject || `Photography Estimate - ${estimate.estimateNumber}`);
                const html = `
                    <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;">
                        <p>Dear ${escapeHtml(estimate.client?.name || "Customer")},</p>
                        <p>Please find your photography estimate details below:</p>
                        <table style="border-collapse:collapse;width:100%;margin:12px 0;">
                            <tr><td style="padding:6px 10px;border:1px solid #ddd;font-weight:bold;">Estimate Number</td><td style="padding:6px 10px;border:1px solid #ddd;">${escapeHtml(estimate.estimateNumber)}</td></tr>
                            <tr><td style="padding:6px 10px;border:1px solid #ddd;font-weight:bold;">Estimate Date</td><td style="padding:6px 10px;border:1px solid #ddd;">${escapeHtml(formatDate(estimate.estimateDate))}</td></tr>
                            <tr><td style="padding:6px 10px;border:1px solid #ddd;font-weight:bold;">Valid Until</td><td style="padding:6px 10px;border:1px solid #ddd;">${escapeHtml(formatDate(estimate.validUntil))}</td></tr>
                            ${showBreakup ? `<tr><td style="padding:6px 10px;border:1px solid #ddd;font-weight:bold;">Base Amount</td><td style="padding:6px 10px;border:1px solid #ddd;">&#8377;${baseTotal.toFixed(2)}</td></tr>
                            <tr><td style="padding:6px 10px;border:1px solid #ddd;font-weight:bold;">GST</td><td style="padding:6px 10px;border:1px solid #ddd;">&#8377;${Number(estimate.gst || 0).toFixed(2)}</td></tr>` : ""}
                            <tr><td style="padding:6px 10px;border:1px solid #ddd;font-weight:bold;">Total</td><td style="padding:6px 10px;border:1px solid #ddd;">&#8377;${Number(estimate.grandTotal || 0).toFixed(2)}</td></tr>
                        </table>
                        <table style="border-collapse:collapse;width:100%;margin:12px 0;">
                            <thead>
                                <tr style="background:#f2f2f2;">
                                    <th style="padding:8px;border:1px solid #ddd;text-align:left;">Event</th>
                                    <th style="padding:8px;border:1px solid #ddd;text-align:left;">Date</th>
                                    <th style="padding:8px;border:1px solid #ddd;text-align:left;">Timing</th>
                                    <th style="padding:8px;border:1px solid #ddd;text-align:left;">Deliverables</th>
                                    <th style="padding:8px;border:1px solid #ddd;text-align:left;">Requirements</th>
                                    ${showBreakup ? '<th style="padding:8px;border:1px solid #ddd;text-align:left;">Cost (INR)</th>' : ""}
                                </tr>
                            </thead>
                            <tbody>${eventRows || `<tr><td colspan="${showBreakup ? 6 : 5}" style="padding:8px;border:1px solid #ddd;">No items</td></tr>`}</tbody>
                        </table>
                        <p>For any queries, feel free to reach out.</p>
                        <p>Warm regards,<br/>Team</p>
                    </div>`;

                if (bodyData.showPreview === true || bodyData.showPreview === "true") {
                    return resolve({ data: { preview: true, subject, html, email } });
                }

                const { data: mailResult } = await EmailService.sendEmail(ctx, {
                    email,
                    subject,
                    html,
                    host: mailerData.host,
                    user: mailerData.email,
                    password: mailerData.password,
                });

                try {
                    await Sendmail.create({
                        title: subject,
                        status: true,
                        company: normalizePk(ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id),
                        email,
                        subject,
                        html,
                        emailFunction: "sendPhotographyEstimateMail",
                        primaryModel: "photographyestimate",
                        modelId: String(estimate.id),
                        sendBy: normalizePk(ctx?.session?.user?.id || ctx?.session?.user?._id),
                    });
                } catch (logError) {
                    sails.log.error("Failed to log photography estimate mail", logError);
                }

                return resolve({ data: { message: mailResult?.message || "Email sent successfully!", email } });
            } catch (error) {
                return reject(error?.statusCode ? error : { statusCode: 500, error });
            }
        });
    },
};
