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

const toNumber = (value, fallback = 0) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
};

const resolvePaymentStatus = (pendingAmount) => {
    if (pendingAmount < 0) return "extra";
    if (pendingAmount === 0) return "paid";
    return "pending";
};

const createTokenPaymentForBooking = async (ctx, booking) => {
    const tokenAmount = toNumber(booking?.tokenAmount);
    if (tokenAmount <= 0) return null;
    const company = normalizePk(booking?.company || ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
    if (!company) return null;

    await sails.redis.setnx("photography:payment:receipt:seq", 90000);
    const receiptSeq = await sails.redis.incr(`photography:payment:receipt:seq:${company}`);
    const prefix = String(ctx?.session?.activeCompany?.paymentReceiptPrefix || "TZ");
    const receiptNo = `${prefix}PH${String(receiptSeq).padStart(6, "0")}`;

    return await PhotographyPayment.create({
        photographyBooking: normalizePk(booking.id),
        client: normalizePk(booking.client),
        agent: normalizePk(booking.agent),
        company,
        amount: tokenAmount,
        paymentDate: new Date(),
        remarks: "Token amount at booking creation",
        receiptNo,
    }).fetch();
};

const CREW_ROLES = ["photographer", "videographer", "drone", "gimbal"];

const normalizeRequirements = (requirements) => {
    const source = requirements && typeof requirements === "object" ? requirements : {};
    const result = {};
    for (const role of CREW_ROLES) {
        result[role] = Math.max(0, toNumber(source[role]));
    }
    return result;
};

const normalizeAssignments = (assignments = []) => {
    if (!Array.isArray(assignments)) return [];
    return assignments
        .map((entry) => {
            const role = String(entry?.role || "").trim().toLowerCase();
            const crew = normalizePk(entry?.crew || entry?.crewId);
            if (!crew || !CREW_ROLES.includes(role)) return null;
            return {
                crew,
                role,
                callTime: String(entry?.callTime || entry?.startTime || "").trim(),
                notes: String(entry?.notes || "").trim(),
            };
        })
        .filter(Boolean);
};

const normalizeItems = (items = []) => {
    if (!Array.isArray(items)) return [];
    return items.map((item) => {
        const deliverables = Array.isArray(item?.deliverables)
            ? item.deliverables.map((entry) => String(entry || "")).filter(Boolean)
            : item?.deliverables
              ? [String(item.deliverables)]
              : [];
        return {
            mainEventName: String(item?.mainEventName || ""),
            startTime: String(item?.startTime || ""),
            timing: String(item?.startTime || item?.timing || ""),
            eventDate: item?.eventDate ? String(item.eventDate) : "",
            durationHours: toNumber(item?.durationHours),
            durationMinutes: toNumber(item?.durationMinutes),
            deliverables,
            requirements: normalizeRequirements(item?.requirements),
            packageCost: toNumber(item?.packageCost),
        };
    });
};

const normalizeEvents = (events = []) => {
    if (!Array.isArray(events)) return [];
    return events.map((event) => ({
        title: String(event?.title || ""),
        deliverables: Array.isArray(event?.deliverables)
            ? event.deliverables.map((entry) => String(entry || "")).filter(Boolean)
            : Array.isArray(event?.dileverables)
              ? event.dileverables.map((entry) => String(entry || "")).filter(Boolean)
              : event?.deliverables
                ? [String(event.deliverables)]
                : event?.dileverables
                  ? [String(event.dileverables)]
                  : [],
        eventDate: event?.eventDate ? String(event.eventDate) : event?.date ? String(event.date) : "",
        startTime: event?.startTime ? String(event.startTime) : "",
        timing: event?.startTime ? String(event.startTime) : event?.timing ? String(event.timing) : event?.time ? String(event.time) : "",
        durationHours: toNumber(event?.durationHours),
        durationMinutes: toNumber(event?.durationMinutes),
        duration: toNumber(event?.duration),
        durationType: String(event?.durationType || ""),
        requirements: normalizeRequirements(event?.requirements),
        assignments: normalizeAssignments(event?.assignments),
    }));
};

const itemsToEvents = (items = []) => {
    return normalizeItems(items).map((item) => ({
        title: String(item?.mainEventName || ""),
        deliverables: Array.isArray(item?.deliverables) ? item.deliverables : [],
        eventDate: item?.eventDate ? String(item.eventDate) : "",
        startTime: item?.startTime ? String(item.startTime) : "",
        timing: item?.timing ? String(item.timing) : "",
        durationHours: toNumber(item?.durationHours),
        durationMinutes: toNumber(item?.durationMinutes),
        duration: toNumber(item?.duration),
        durationType: String(item?.durationType || ""),
        requirements: normalizeRequirements(item?.requirements),
        assignments: [],
    }));
};

const eventsToItems = (events = []) => {
    return normalizeEvents(events).map((event) => ({
        mainEventName: String(event?.title || ""),
        startTime: String(event?.startTime || ""),
        timing: String(event?.timing || ""),
        eventDate: event?.eventDate ? String(event.eventDate) : "",
        durationHours: toNumber(event?.durationHours),
        durationMinutes: toNumber(event?.durationMinutes),
        deliverables: Array.isArray(event?.deliverables) ? event.deliverables : [],
        requirements: normalizeRequirements(event?.requirements),
        packageCost: 0,
    }));
};

const enrichBookings = async (records = []) => {
    const clientIds = [...new Set(records.map((item) => normalizePk(item.client)).filter(Boolean))];
    const agentIds = [...new Set(records.map((item) => normalizePk(item.agent)).filter(Boolean))];
    const estimateIds = [...new Set(records.map((item) => normalizePk(item.estimate)).filter(Boolean))];
    const crewIds = [
        ...new Set(
            records.flatMap((record) =>
                (Array.isArray(record.event) ? record.event : []).flatMap((event) =>
                    (Array.isArray(event?.assignments) ? event.assignments : []).map((assignment) => normalizePk(assignment?.crew)),
                ),
            ),
        ),
    ].filter(Boolean);
    const [clients, agents, estimates, crewMembers] = await Promise.all([
        clientIds.length ? PhotographyClient.find({ where: { id: clientIds } }) : [],
        agentIds.length ? User.find({ where: { id: agentIds }, select: ["id", "name", "email", "mobile", "type"] }) : [],
        estimateIds.length ? PhotographyEstimate.find({ where: { id: estimateIds }, select: ["id", "estimateNumber"] }) : [],
        crewIds.length
            ? PhotographyCrew.find({
                  where: { id: crewIds, isDeleted: { "!=": true } },
                  select: ["id", "name", "roles", "employmentType", "phone", "whatsappNumber", "email"],
              })
            : [],
    ]);
    const clientMap = clients.reduce((acc, item) => {
        acc[String(item.id)] = item;
        return acc;
    }, {});
    const agentMap = agents.reduce((acc, item) => {
        acc[String(item.id)] = item;
        return acc;
    }, {});
    const estimateMap = estimates.reduce((acc, item) => {
        acc[String(item.id)] = item;
        return acc;
    }, {});
    const crewMap = crewMembers.reduce((acc, item) => {
        acc[String(item.id)] = item;
        return acc;
    }, {});
    return records.map((record) => ({
        ...record,
        client: clientMap[normalizePk(record.client)] || record.client,
        agent: agentMap[normalizePk(record.agent)] || record.agent,
        estimate: estimateMap[normalizePk(record.estimate)] || record.estimate,
        event: normalizeEvents(record.event).map((event) => ({
            ...event,
            assignments: event.assignments.map((assignment) => ({
                ...assignment,
                crew: crewMap[assignment.crew] || { id: assignment.crew },
            })),
        })),
        items: eventsToItems(record.event),
    }));
};

module.exports = {
    find: function (ctx, filter = {}, params = {}) {
        return new Promise(async (resolve, reject) => {
            const where = { ...filter };
            const company = normalizePk(ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
            if (company) where.company = company;
            if (!where.hasOwnProperty("isDeleted")) where.isDeleted = { "!=": true };
            if (where.bookingNumber && String(where.bookingNumber).trim()) where.bookingNumber = { contains: String(where.bookingNumber).trim() };
            if (where.client) where.client = normalizePk(where.client);
            if (where.agent) where.agent = normalizePk(where.agent);
            if (where.estimate) where.estimate = normalizePk(where.estimate);

            const page = Number(params?.pagination?.page || 1) || 1;
            let limit = Number(params?.pagination?.limit || 10) || 10;
            if (String(params?.pagination?.limit || "").toLowerCase() === "all") limit = 0;

            const query = { where, sort: "createdAt DESC" };
            if (limit > 0) {
                query.skip = (page - 1) * limit;
                query.limit = limit;
            }

            try {
                const records = await PhotographyBooking.find(query).meta({ makeLikeModifierCaseInsensitive: true });
                const merged = await enrichBookings(records);
                if (params.totalCount) {
                    const totalCount = await PhotographyBooking.count(where).meta({ makeLikeModifierCaseInsensitive: true });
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
            payload.client = normalizePk(payload.client);
            payload.agent = normalizePk(payload.agent);
            payload.estimate = normalizePk(payload.estimate);
            payload.company = normalizePk(payload.company || ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
            payload.event = normalizeEvents(payload.event);
            const payloadItems = normalizeItems(payload.items);
            if (!payload.event.length && payloadItems.length) payload.event = itemsToEvents(payloadItems);
            delete payload.items;
            payload.amount = toNumber(payload.amount);
            payload.gst = toNumber(payload.gst);
            payload.totalAmount = toNumber(payload.totalAmount, payload.amount + payload.gst);
            payload.tokenAmount = toNumber(payload.tokenAmount);
            payload.pendingAmount = toNumber(payload.pendingAmount, payload.totalAmount - payload.tokenAmount);
            payload.paymentStatus = resolvePaymentStatus(payload.pendingAmount);

            if (!payload.company) return reject({ statusCode: 400, error: { message: "Company is required!" } });
            if (!payload.estimate) return reject({ statusCode: 400, error: { message: "Estimate is required!" } });
            if (!payload.client) return reject({ statusCode: 400, error: { message: "Client is required!" } });
            if (!payload.agent) return reject({ statusCode: 400, error: { message: "Agent is required!" } });

            try {
                await sails.redis.setnx("photography:booking:number:seq", 310000);
                const seq = await sails.redis.incr("photography:booking:number:seq");
                payload.bookingNumber = payload.bookingNumber || `PBK_${String(seq).padStart(6, "0")}`;
                const created = await PhotographyBooking.create(payload).fetch();
                await createTokenPaymentForBooking(ctx, created);
                return resolve({ data: created });
            } catch (error) {
                return reject({ statusCode: 500, error });
            }
        });
    },

    convertEstimate: function (ctx, estimateId, data = {}) {
        return new Promise(async (resolve, reject) => {
            const company = normalizePk(ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
            const where = { id: estimateId, isDeleted: { "!=": true } };
            if (company) where.company = company;
            try {
                const estimate = await PhotographyEstimate.findOne(where);
                if (!estimate) return reject({ statusCode: 404, error: { message: "Estimate not found" } });

                if (estimate.booking) {
                    const existing = await PhotographyBooking.findOne({ id: estimate.booking, isDeleted: { "!=": true } });
                    if (existing) return resolve({ data: existing, alreadyConverted: true });
                }

                const editedItems = normalizeItems(data.items);
                const editedEvents = normalizeEvents(data.event);
                const hasEditedItems = editedItems.length > 0;
                const hasEditedEvents = editedEvents.length > 0;
                const estimateItems = normalizeItems(estimate.items);
                const estimateEvents = normalizeEvents(estimate.event);
                const bookingItems = hasEditedItems
                    ? editedItems
                    : hasEditedEvents
                      ? eventsToItems(editedEvents)
                      : estimateItems.length
                        ? estimateItems
                        : eventsToItems(estimateEvents);
                const bookingEvents = hasEditedEvents
                    ? editedEvents
                    : hasEditedItems
                      ? itemsToEvents(editedItems)
                      : estimateEvents.length
                        ? estimateEvents
                        : itemsToEvents(estimateItems);
                const amountFromItems = bookingItems.reduce((sum, item) => sum + toNumber(item.packageCost), 0);
                const amount = toNumber(data.amount, amountFromItems);
                const gst = toNumber(data.gst, toNumber(estimate.gst));
                const tokenAmount = toNumber(data.tokenAmount);
                const totalAmount = toNumber(data.totalAmount, amount + gst);
                if (tokenAmount > totalAmount) {
                    return reject({ statusCode: 400, error: { message: "Token amount cannot be greater than total amount" } });
                }

                const payload = {
                    estimate: normalizePk(estimate.id),
                    client: normalizePk(estimate.client),
                    agent: normalizePk(estimate.agent),
                    company: normalizePk(estimate.company || company),
                    event: bookingEvents,
                    amount,
                    gst,
                    totalAmount,
                    tokenAmount,
                    pendingAmount: totalAmount - tokenAmount,
                    paymentStatus: resolvePaymentStatus(totalAmount - tokenAmount),
                };

                const { data: booking } = await this.create(ctx, payload);
                await PhotographyEstimate.updateOne({ id: estimate.id }).set({ booking: booking.id });
                return resolve({ data: booking });
            } catch (error) {
                return reject(error?.statusCode ? error : { statusCode: 500, error });
            }
        });
    },

    findOne: function (ctx, id) {
        return new Promise(async (resolve, reject) => {
            const where = { id, isDeleted: { "!=": true } };
            const company = normalizePk(ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
            if (company) where.company = company;
            try {
                const record = await PhotographyBooking.findOne(where);
                if (!record) return reject({ statusCode: 404, error: { message: "Booking not found" } });
                const [merged] = await enrichBookings([record]);
                return resolve({ data: merged });
            } catch (error) {
                return reject({ statusCode: 500, error });
            }
        });
    },

    updateOne: function (ctx, id, data) {
        return new Promise(async (resolve, reject) => {
            const where = { id, isDeleted: { "!=": true } };
            const company = normalizePk(ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
            if (company) where.company = company;
            const payload = { ...(data || {}) };
            if (payload.client) payload.client = normalizePk(payload.client);
            if (payload.agent) payload.agent = normalizePk(payload.agent);
            if (payload.estimate) payload.estimate = normalizePk(payload.estimate);
            if (payload.company) payload.company = normalizePk(payload.company);
            const updateItems = normalizeItems(payload.items);
            const updateEvents = normalizeEvents(payload.event);
            if (!updateEvents.length && updateItems.length) payload.event = itemsToEvents(updateItems);
            if (updateEvents.length) payload.event = updateEvents;
            delete payload.items;
            if (payload.hasOwnProperty("amount")) payload.amount = toNumber(payload.amount);
            if (payload.hasOwnProperty("gst")) payload.gst = toNumber(payload.gst);
            if (payload.hasOwnProperty("totalAmount")) payload.totalAmount = toNumber(payload.totalAmount);
            if (payload.hasOwnProperty("tokenAmount")) payload.tokenAmount = toNumber(payload.tokenAmount);
            if (payload.hasOwnProperty("pendingAmount")) payload.pendingAmount = toNumber(payload.pendingAmount);
            if (payload.hasOwnProperty("pendingAmount")) payload.paymentStatus = resolvePaymentStatus(payload.pendingAmount);
            try {
                const updated = await PhotographyBooking.updateOne(where).set(payload);
                if (!updated) return reject({ statusCode: 404, error: { message: "Booking not found" } });
                return resolve({ data: updated });
            } catch (error) {
                return reject({ statusCode: 500, error });
            }
        });
    },

    timetable: function (ctx, params = {}) {
        return new Promise(async (resolve, reject) => {
            const company = normalizePk(ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
            try {
                const where = { isDeleted: { "!=": true } };
                if (company) where.company = company;
                const bookings = await PhotographyBooking.find({ where, sort: "createdAt DESC" });
                const merged = await enrichBookings(bookings);

                const from = params.from ? new Date(params.from) : null;
                const to = params.to ? new Date(params.to) : null;
                const fromOk = from && !Number.isNaN(from.getTime()) ? from : null;
                const toOk = to && !Number.isNaN(to.getTime()) ? to : null;

                const parseEventDate = (value) => {
                    if (!value) return null;
                    const date = new Date(value);
                    return Number.isNaN(date.getTime()) ? null : date;
                };

                const dateKey = (date) => {
                    const year = date.getFullYear();
                    const month = String(date.getMonth() + 1).padStart(2, "0");
                    const day = String(date.getDate()).padStart(2, "0");
                    return `${year}-${month}-${day}`;
                };

                const crewEngagements = [];
                const unassignedEvents = [];
                const crewIdSet = new Set();

                for (const booking of merged) {
                    for (const event of Array.isArray(booking.event) ? booking.event : []) {
                        const eventDate = parseEventDate(event.eventDate);
                        if (!eventDate) continue;
                        if (fromOk && eventDate < new Date(fromOk.getFullYear(), fromOk.getMonth(), fromOk.getDate())) continue;
                        if (toOk && eventDate > new Date(toOk.getFullYear(), toOk.getMonth(), toOk.getDate(), 23, 59, 59, 999)) continue;

                        const eventInfo = {
                            bookingId: String(booking.id),
                            bookingNumber: String(booking.bookingNumber || ""),
                            clientName: String(booking.client?.name || ""),
                            clientPhone: String(booking.client?.phone || ""),
                            clientWhatsapp: String(booking.client?.whatsappNumber || ""),
                            eventTitle: String(event.title || ""),
                            eventDate: String(event.eventDate || ""),
                            dateKey: dateKey(eventDate),
                            timing: String(event.timing || ""),
                            requirements: event.requirements || {},
                        };

                        const assignments = Array.isArray(event.assignments) ? event.assignments : [];
                        if (!assignments.length) {
                            unassignedEvents.push(eventInfo);
                            continue;
                        }
                        for (const assignment of assignments) {
                            const crew = assignment.crew && typeof assignment.crew === "object" ? assignment.crew : { id: assignment.crew };
                            const crewId = normalizePk(crew.id);
                            crewIdSet.add(crewId);
                            crewEngagements.push({
                                crewId,
                                crewName: String(crew.name || ""),
                                crewRoles: Array.isArray(crew.roles) ? crew.roles : [],
                                employmentType: String(crew.employmentType || ""),
                                crewPhone: String(crew.phone || ""),
                                crewWhatsapp: String(crew.whatsappNumber || ""),
                                crewEmail: String(crew.email || ""),
                                role: String(assignment.role || ""),
                                callTime: String(assignment.callTime || ""),
                                notes: String(assignment.notes || ""),
                                ...eventInfo,
                            });
                        }
                    }
                }

                const crewIds = [...crewIdSet].filter(Boolean);
                const crewList = crewIds.length
                    ? await PhotographyCrew.find({
                          where: { id: crewIds, isDeleted: { "!=": true } },
                          select: ["id", "name", "roles", "employmentType", "phone", "whatsappNumber", "email"],
                      })
                    : [];

                const summary = crewList.map((crew) => {
                    const engagements = crewEngagements.filter((entry) => entry.crewId === String(crew.id));
                    const roleCounts = {};
                    for (const role of CREW_ROLES) roleCounts[role] = engagements.filter((entry) => entry.role === role).length;
                    return {
                        crew: {
                            id: String(crew.id),
                            name: String(crew.name || ""),
                            roles: Array.isArray(crew.roles) ? crew.roles : [],
                            employmentType: String(crew.employmentType || ""),
                            phone: String(crew.phone || ""),
                            whatsappNumber: String(crew.whatsappNumber || ""),
                            email: String(crew.email || ""),
                        },
                        totalEngagements: engagements.length,
                        engagedDays: [...new Set(engagements.map((entry) => entry.dateKey))].length,
                        roleCounts,
                    };
                });

                return resolve({
                    data: {
                        engagements: crewEngagements,
                        unassignedEvents,
                        summary,
                        crew: crewList.map((crew) => ({ ...crew, roles: Array.isArray(crew.roles) ? crew.roles : [] })),
                    },
                });
            } catch (error) {
                return reject({ statusCode: 500, error });
            }
        });
    },

    sendBookingMail: function (ctx, id, bodyData = {}) {
        return new Promise(async (resolve, reject) => {
            try {
                const { data: booking } = await this.findOne(ctx, id);
                if (!booking) return reject({ statusCode: 404, error: { message: "Booking not found" } });

                const email = String(bodyData.email || booking.client?.email || "").trim();
                if (!email) return reject({ statusCode: 400, error: { message: "Email is required" } });

                const [mailerData] = await MailerService.find(ctx, { emailFunction: "sendPhotographyBookingMail", status: true });
                if (!mailerData) {
                    return reject({ statusCode: 400, error: { message: "sendPhotographyBookingMail mailer not configured. Add it in Settings -> Mailer." } });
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

                const eventRows = (Array.isArray(booking.event) ? booking.event : [])
                    .map((event) => {
                        const deliverables = (Array.isArray(event.deliverables) ? event.deliverables : [])
                            .map((entry) => escapeHtml(entry))
                            .join(", ");
                        const requirements = event.requirements || {};
                        const reqSummary = CREW_ROLES.filter((role) => toNumber(requirements[role]) > 0)
                            .map((role) => `${role}: ${toNumber(requirements[role])}`)
                            .join(", ");
                        return `<tr>
                            <td style="padding:8px;border:1px solid #ddd;">${escapeHtml(event.title)}</td>
                            <td style="padding:8px;border:1px solid #ddd;">${escapeHtml(formatDate(event.eventDate))}</td>
                            <td style="padding:8px;border:1px solid #ddd;">${escapeHtml(event.timing || "-")}</td>
                            <td style="padding:8px;border:1px solid #ddd;">${deliverables || "-"}</td>
                            <td style="padding:8px;border:1px solid #ddd;">${reqSummary || "-"}</td>
                        </tr>`;
                    })
                    .join("");

                const subject = String(bodyData.subject || `Photography Booking Confirmation - ${booking.bookingNumber}`);
                const html = `
                    <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;">
                        <p>Dear ${escapeHtml(booking.client?.name || "Customer")},</p>
                        <p>Thank you for confirming your photography booking with us. Here are your booking details:</p>
                        <table style="border-collapse:collapse;width:100%;margin:12px 0;">
                            <tr><td style="padding:6px 10px;border:1px solid #ddd;font-weight:bold;">Booking Number</td><td style="padding:6px 10px;border:1px solid #ddd;">${escapeHtml(booking.bookingNumber)}</td></tr>
                            <tr><td style="padding:6px 10px;border:1px solid #ddd;font-weight:bold;">Booking Date</td><td style="padding:6px 10px;border:1px solid #ddd;">${escapeHtml(formatDate(booking.createdAt))}</td></tr>
                            <tr><td style="padding:6px 10px;border:1px solid #ddd;font-weight:bold;">Base Amount</td><td style="padding:6px 10px;border:1px solid #ddd;">&#8377;${toNumber(booking.amount).toFixed(2)}</td></tr>
                            <tr><td style="padding:6px 10px;border:1px solid #ddd;font-weight:bold;">GST</td><td style="padding:6px 10px;border:1px solid #ddd;">&#8377;${toNumber(booking.gst).toFixed(2)}</td></tr>
                            <tr><td style="padding:6px 10px;border:1px solid #ddd;font-weight:bold;">Total Amount</td><td style="padding:6px 10px;border:1px solid #ddd;">&#8377;${toNumber(booking.totalAmount).toFixed(2)}</td></tr>
                            <tr><td style="padding:6px 10px;border:1px solid #ddd;font-weight:bold;">Token Paid</td><td style="padding:6px 10px;border:1px solid #ddd;">&#8377;${toNumber(booking.tokenAmount).toFixed(2)}</td></tr>
                            <tr><td style="padding:6px 10px;border:1px solid #ddd;font-weight:bold;">Pending</td><td style="padding:6px 10px;border:1px solid #ddd;">&#8377;${toNumber(booking.pendingAmount).toFixed(2)}</td></tr>
                        </table>
                        <table style="border-collapse:collapse;width:100%;margin:12px 0;">
                            <thead>
                                <tr style="background:#f2f2f2;">
                                    <th style="padding:8px;border:1px solid #ddd;text-align:left;">Event</th>
                                    <th style="padding:8px;border:1px solid #ddd;text-align:left;">Date</th>
                                    <th style="padding:8px;border:1px solid #ddd;text-align:left;">Timing</th>
                                    <th style="padding:8px;border:1px solid #ddd;text-align:left;">Deliverables</th>
                                    <th style="padding:8px;border:1px solid #ddd;text-align:left;">Requirements</th>
                                </tr>
                            </thead>
                            <tbody>${eventRows || '<tr><td colspan="5" style="padding:8px;border:1px solid #ddd;">No events</td></tr>'}</tbody>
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
                        emailFunction: "sendPhotographyBookingMail",
                        primaryModel: "photographybooking",
                        modelId: String(booking.id),
                        sendBy: normalizePk(ctx?.session?.user?.id || ctx?.session?.user?._id),
                    });
                } catch (logError) {
                    sails.log.error("Failed to log photography booking mail", logError);
                }

                return resolve({ data: { message: mailResult?.message || "Email sent successfully!", email } });
            } catch (error) {
                return reject(error?.statusCode ? error : { statusCode: 500, error });
            }
        });
    },

    sendCrewAssignmentMail: function (ctx, id, bodyData = {}) {
        return new Promise(async (resolve, reject) => {
            try {
                const { data: booking } = await this.findOne(ctx, id);
                if (!booking) return reject({ statusCode: 404, error: { message: "Booking not found" } });

                const crewId = normalizePk(bodyData.crewId);
                if (!crewId) return reject({ statusCode: 400, error: { message: "crewId is required" } });
                const crewRecord = await PhotographyCrew.findOne({ id: crewId, isDeleted: { "!=": true } });
                if (!crewRecord) return reject({ statusCode: 404, error: { message: "Crew member not found" } });

                const email = String(bodyData.email || crewRecord.email || "").trim();
                if (!email) return reject({ statusCode: 400, error: { message: "Crew email is missing" } });

                const [mailerData] = await MailerService.find(ctx, { emailFunction: "sendPhotographyCrewMail", status: true });
                if (!mailerData) {
                    return reject({ statusCode: 400, error: { message: "sendPhotographyCrewMail mailer not configured. Add it in Settings -> Mailer." } });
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

                const assignments = [];
                for (const event of Array.isArray(booking.event) ? booking.event : []) {
                    for (const assignment of Array.isArray(event.assignments) ? event.assignments : []) {
                        const assignedCrewId = normalizePk(assignment.crew && typeof assignment.crew === "object" ? assignment.crew.id : assignment.crew);
                        if (assignedCrewId !== crewId) continue;
                        assignments.push({ event, assignment });
                    }
                }
                if (!assignments.length) {
                    return reject({ statusCode: 400, error: { message: "This crew member has no assignments on this booking" } });
                }

                const eventRows = assignments
                    .map(({ event, assignment }) => `<tr>
                        <td style="padding:8px;border:1px solid #ddd;">${escapeHtml(event.title)}</td>
                        <td style="padding:8px;border:1px solid #ddd;">${escapeHtml(formatDate(event.eventDate))}</td>
                        <td style="padding:8px;border:1px solid #ddd;">${escapeHtml(assignment.callTime || event.timing || "-")}</td>
                        <td style="padding:8px;border:1px solid #ddd;">${escapeHtml(assignment.role)}</td>
                    </tr>`)
                    .join("");

                const subject = String(bodyData.subject || `Photography Assignment - ${booking.bookingNumber}`);
                const html = `
                    <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;">
                        <p>Hi ${escapeHtml(crewRecord.name)},</p>
                        <p>You have been assigned to the following events:</p>
                        <table style="border-collapse:collapse;width:100%;margin:12px 0;">
                            <thead>
                                <tr style="background:#f2f2f2;">
                                    <th style="padding:8px;border:1px solid #ddd;text-align:left;">Event</th>
                                    <th style="padding:8px;border:1px solid #ddd;text-align:left;">Date</th>
                                    <th style="padding:8px;border:1px solid #ddd;text-align:left;">Call Time</th>
                                    <th style="padding:8px;border:1px solid #ddd;text-align:left;">Role</th>
                                </tr>
                            </thead>
                            <tbody>${eventRows}</tbody>
                        </table>
                        <p><b>Booking:</b> ${escapeHtml(booking.bookingNumber)} &nbsp; <b>Client:</b> ${escapeHtml(booking.client?.name || "")}</p>
                        <p>Please arrive 15 minutes before the call time. Contact the office for any questions.</p>
                        <p>Thanks,<br/>Team</p>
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
                        emailFunction: "sendPhotographyCrewMail",
                        primaryModel: "photographybooking",
                        modelId: String(booking.id),
                        sendBy: normalizePk(ctx?.session?.user?.id || ctx?.session?.user?._id),
                    });
                } catch (logError) {
                    sails.log.error("Failed to log photography crew mail", logError);
                }

                return resolve({ data: { message: mailResult?.message || "Email sent successfully!", email } });
            } catch (error) {
                return reject(error?.statusCode ? error : { statusCode: 500, error });
            }
        });
    },
};
