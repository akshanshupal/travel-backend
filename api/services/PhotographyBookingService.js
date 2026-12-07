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

const createTokenPaymentForBooking = async (ctx, booking, paymentStore = null) => {
    const tokenAmount = toNumber(booking?.tokenAmount);
    if (tokenAmount <= 0) return null;
    const company = normalizePk(booking?.company || ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
    if (!company) return null;

    await sails.redis.setnx("photography:payment:receipt:seq", 90000);
    const receiptSeq = await sails.redis.incr(`photography:payment:receipt:seq:${company}`);
    const prefix = String(ctx?.session?.activeCompany?.paymentReceiptPrefix || "TZ");
    const receiptNo = `${prefix}PH${String(receiptSeq).padStart(6, "0")}`;

    const store = normalizePk(paymentStore);
    const payment = {
        photographyBooking: normalizePk(booking.id),
        client: normalizePk(booking.client),
        agent: normalizePk(booking.agent),
        company,
        amount: tokenAmount,
        paymentDate: new Date(),
        remarks: "Token amount at booking creation",
        receiptNo,
        // Token money is received from the client, so it is a credit.
        paymentTo: "paymentToCompany",
        paymentType: "Cr",
    };
    // Map the token payment to the selected payment mode, when one was chosen.
    if (store) payment.paymentStore = store;

    return await PhotographyPayment.create(payment).fetch();
};

// Only people-fillable roles. Drone and gimbal are equipment add-ons: they carry a
// required count but an operator is any photographer/videographer, so they never get
// their own assignment row.
const CREW_ROLES = ["photographer", "videographer"];

// Requirement keys — crew roles plus equipment add-ons whose quantity matters.
const REQUIREMENT_KEYS = ["photographer", "videographer", "drone", "gimbal"];

const normalizeRequirements = (requirements) => {
    const source = requirements && typeof requirements === "object" ? requirements : {};
    const result = {};
    for (const key of REQUIREMENT_KEYS) {
        result[key] = Math.max(0, toNumber(source[key]));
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

const normalizeEventId = (event, index) => {
    const existing = String(event?.id || event?.eventId || "").trim();
    if (existing && /^[a-f0-9]{24}$/i.test(existing)) return existing;
    return "";
};

const normalizeHead = (head) => {
    const source = head && typeof head === "object" ? head : {};
    const crew = normalizePk(source.crew || source.crewId);
    if (!crew) return null;
    return {
        crew,
        callTime: String(source.callTime || "").trim(),
        notes: String(source.notes || "").trim(),
    };
};

const normalizeEvents = (events = []) => {
    if (!Array.isArray(events)) return [];
    return events.map((event, index) => {
        const id = normalizeEventId(event, index);
        return {
            ...(id ? { id } : {}),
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
            head: normalizeHead(event?.head),
        };
    });
};

const itemsToEvents = (items = []) => {
    return normalizeItems(items).map((item) => ({
        id: new (require("mongodb").ObjectId)().toString(),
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
        head: null,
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

const reconcileHeadWithAssignments = (events = []) =>
    events.map((event) => {
        if (!event.head) return event;
        const assignedIds = new Set(event.assignments.map((assignment) => assignment.crew));
        return assignedIds.has(event.head.crew) ? event : { ...event, head: null };
    });

const withEventIds = (events = []) =>
    events.map((event) => {
        const id = normalizeEventId(event);
        return id ? { ...event, id } : { ...event, id: new (require("mongodb").ObjectId)().toString() };
    });

const enrichBookings = async (records = []) => {
    const clientIds = [...new Set(records.map((item) => normalizePk(item.client)).filter(Boolean))];
    const agentIds = [...new Set(records.map((item) => normalizePk(item.agent)).filter(Boolean))];
    const estimateIds = [...new Set(records.map((item) => normalizePk(item.estimate)).filter(Boolean))];
    const crewIds = [
        ...new Set(
            records.flatMap((record) =>
                (Array.isArray(record.event) ? record.event : []).flatMap((event) => [
                    ...(Array.isArray(event?.assignments) ? event.assignments : []).map((assignment) => normalizePk(assignment?.crew)),
                    normalizePk(event?.head?.crew),
                ]),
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
        event: withEventIds(normalizeEvents(record.event)).map((event) => ({
            ...event,
            head: event.head
                ? {
                      ...event.head,
                      crew: crewMap[event.head.crew] || { id: event.head.crew },
                  }
                : null,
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
            payload.event = reconcileHeadWithAssignments(withEventIds(normalizeEvents(payload.event)));
            const payloadItems = normalizeItems(payload.items);
            if (!payload.event.length && payloadItems.length) payload.event = itemsToEvents(payloadItems);
            delete payload.items;
            // Payment mode for the token payment — not a booking attribute, so keep it aside.
            const tokenPaymentStore = normalizePk(payload.paymentStore);
            delete payload.paymentStore;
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
                await createTokenPaymentForBooking(ctx, created, tokenPaymentStore);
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
                    paymentStore: normalizePk(data.paymentStore),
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
            const updateEvents = withEventIds(normalizeEvents(payload.event));
            if (!updateEvents.length && updateItems.length) payload.event = itemsToEvents(updateItems);
            if (updateEvents.length) payload.event = reconcileHeadWithAssignments(updateEvents);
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
                            // Needed to match inventory assignments, which are keyed by event id.
                            eventId: String(event.id || ""),
                            eventTitle: String(event.title || ""),
                            eventDate: String(event.eventDate || ""),
                            dateKey: dateKey(eventDate),
                            timing: String(event.timing || ""),
                            startTime: String(event.startTime || ""),
                            durationHours: toNumber(event.durationHours),
                            durationMinutes: toNumber(event.durationMinutes),
                            requirements: event.requirements || {},
                            head: event.head && typeof event.head.crew === "object" ? { id: normalizePk(event.head.crew.id), name: String(event.head.crew.name || "") } : null,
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


                const L = PhotographyMailLayoutService;
                const escapeHtml = L.escapeHtml;
                const escapeHtmlCrew = L.escapeHtml;
                // Photography brand details (More → Company Info), falling back to company config.
                const company = await L.resolvePhotographyCompany(ctx);
                const events = Array.isArray(booking.event) ? booking.event : [];
                const totalAmount = toNumber(booking.totalAmount);
                const paidAmount = Math.max(totalAmount - toNumber(booking.pendingAmount), 0);

                const eventRows = events.map((event) => {
                    const crewLine = (Array.isArray(event.assignments) ? event.assignments : [])
                        .map((assignment) => `${escapeHtmlCrew(assignment.crew?.name)} <span style="color:#6b7280;">(${escapeHtmlCrew(assignment.role)})</span>`)
                        .join(", ");
                    const headLine = event.head?.crew?.name
                        ? `<div style="font-size:12px;color:#111827;font-weight:600;">${escapeHtmlCrew(event.head.crew.name)}</div><div style="font-size:11px;color:#6b7280;">Event Head</div>`
                        : '<span style="color:#9ca3af;">Not assigned</span>';
                    return [
                        `<strong>${escapeHtmlCrew(event.title)}</strong>${event.head?.callTime ? `<div style="font-size:11px;color:#6b7280;margin-top:2px;">Head call time ${escapeHtmlCrew(event.head.callTime)}</div>` : ""}`,
                        `${L.formatDate(event.eventDate)}<div style="font-size:11px;color:#6b7280;margin-top:2px;">${L.durationLabel(event.durationHours, event.durationMinutes)}</div>`,
                        L.formatTiming(event),
                        `<div style="font-size:12px;line-height:17px;color:#374151;">${(Array.isArray(event.deliverables) ? event.deliverables : []).map((entry) => escapeHtmlCrew(entry)).join("<br/>") || "-"}</div>`,
                        `<div style="font-size:12px;line-height:17px;">${crewLine || "-"}</div>`,
                        headLine,
                    ];
                });

                const subject = String(bodyData.subject || `${booking.bookingNumber} | Photography Booking Confirmation`);
                const html = L.mailShell({
                    company,
                    title: "Booking Confirmation",
                    kicker: "Photography Services",
                    preheader: `Booking ${booking.bookingNumber} confirmed for ${booking.client?.name || "you"}.`,
                    body: `
                        ${L.paragraph(`Dear ${booking.client?.name || "Customer"},`)}
                        ${L.paragraph("Thank you for choosing us. Your photography booking is confirmed — the schedule, crew and payment summary are below.")}
                        ${L.infoGrid([
                            ["Booking No.", escapeHtmlCrew(booking.bookingNumber)],
                            ["Booking Date", L.formatDate(booking.createdAt)],
                            ["Client", escapeHtmlCrew(booking.client?.name || "-")],
                            ["Contact", escapeHtmlCrew(booking.client?.phone || booking.client?.whatsappNumber || "-")],
                            ["Events", String(events.length)],
                            ["Event Head", events.length ? escapeHtmlCrew(events.filter((event) => event.head?.crew?.name).map((event) => event.head.crew.name).filter((v, i, a) => a.indexOf(v) === i).join(", ") || "-") : "-"],
                        ])}
                        ${L.sectionTitle("Event Schedule", "Date, timing and the crew assigned to each event.")}
                        ${L.dataTable(
                            [
                                { label: "Event" },
                                { label: "Date" },
                                { label: "Timing" },
                                { label: "Deliverables" },
                                { label: "Crew" },
                                { label: "Event Head" },
                            ],
                            eventRows,
                            "No events scheduled",
                        )}
                        ${L.sectionTitle("Payment Summary")}
                        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
                            <tr>
                                <td style="padding:0;">
                                    ${L.totalsTable([
                                        ["Base Amount", L.INR(booking.amount)],
                                        ["GST", L.INR(booking.gst)],
                                        ["Total Amount", L.INR(totalAmount), true],
                                    ])}
                                </td>
                                <td width="40%" style="padding:0;vertical-align:top;">
                                    ${L.totalsTable([
                                        ["Amount Paid", L.INR(paidAmount)],
                                        ["Balance Due", L.INR(booking.pendingAmount), toNumber(booking.pendingAmount) > 0],
                                    ])}
                                </td>
                            </tr>
                        </table>
                        ${toNumber(booking.pendingAmount) > 0 ? `<div style="display:inline-block;padding:8px 14px;border-radius:8px;background:#fff7ed;border:1px solid #fed7aa;font-size:12px;color:#9a3412;font-weight:600;">Balance of ${L.INR(booking.pendingAmount)} is due</div>` : `<div style="display:inline-block;padding:8px 14px;border-radius:8px;background:#ecfdf5;border:1px solid #a7f3d0;font-size:12px;color:#065f46;font-weight:600;">Fully paid — thank you!</div>`}
                        <div style="margin-top:24px;padding-top:16px;border-top:1px solid #e5e7eb;">
                            ${L.paragraph("For any queries or changes to the schedule, just reply to this e-mail.", { muted: true })}
                            ${L.paragraph(`Warm regards,<br/><strong>${escapeHtml(company.name)}</strong> team`, { muted: true })}
                        </div>
                    `,
                });

                const [mailerData] = bodyData.showPreview === true || bodyData.showPreview === "true" ? [null] : await MailerService.find(ctx, { emailFunction: "sendPhotographyBookingMail", status: true });
                if (!bodyData.showPreview && !mailerData) {
                    return reject({ statusCode: 400, error: { message: "sendPhotographyBookingMail mailer not configured. Add it in Settings -> Mailer." } });
                }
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


                const L = PhotographyMailLayoutService;
                const escapeHtml = L.escapeHtml;
                const escapeHtmlCrew = L.escapeHtml;
                // Photography brand details (More → Company Info), falling back to company config.
                const company = await L.resolvePhotographyCompany(ctx);

                const assignments = [];
                for (const event of Array.isArray(booking.event) ? booking.event : []) {
                    for (const assignment of Array.isArray(event.assignments) ? event.assignments : []) {
                        const assignedCrewId = normalizePk(assignment.crew && typeof assignment.crew === "object" ? assignment.crew.id : assignment.crew);
                        if (assignedCrewId !== crewId) continue;
                        assignments.push({ event, assignment });
                    }
                }
                const isEventHead = (Array.isArray(booking.event) ? booking.event : []).some((event) => normalizePk(event?.head?.crew?.id || event?.head?.crew) === crewId);
                if (!assignments.length && !isEventHead) {
                    return reject({ statusCode: 400, error: { message: "This crew member has no assignments on this booking" } });
                }

                const inventoryByEvent = new Map();
                try {
                    const kit = await PhotographyInventoryAssignment.find({
                        where: { booking: booking.id, headCrew: crewId, status: "assigned", isDeleted: { "!=": true } },
                    }).populate("item");
                    for (const row of kit) {
                        const key = String(row.eventId || "");
                        if (!inventoryByEvent.has(key)) inventoryByEvent.set(key, []);
                        inventoryByEvent.get(key).push(`${escapeHtml(row.item?.name || "Item")}${toNumber(row.assignedQty) > 1 ? ` <span style="color:#6b7280;">x${toNumber(row.assignedQty)}</span>` : ""}`);
                    }
                } catch (kitError) {
                    sails.log.warn("Photography crew mail: inventory lookup failed", kitError);
                }

                const eventsSeen = new Set();
                const scheduleRows = [];
                for (const { event, assignment } of assignments) {
                    const eventId = String(event.id || event.title || "");
                    const head = normalizePk(event.head?.crew?.id || event.head?.crew) === crewId;
                    const already = eventsSeen.has(eventId);
                    eventsSeen.add(eventId);
                    const kitLines = inventoryByEvent.get(eventId) || [];
                    scheduleRows.push([
                        `<strong>${escapeHtmlCrew(event.title)}</strong>${head ? ` <span style="display:inline-block;padding:1px 6px;border-radius:999px;background:#eef2ff;color:#4338ca;font-size:10px;font-weight:700;text-transform:uppercase;">Event Head</span>` : ""}`,
                        L.formatDate(event.eventDate),
                        L.formatTiming(event),
                        escapeHtmlCrew(assignment.callTime || event.head?.callTime || "-"),
                        `<span style="text-transform:capitalize;">${escapeHtmlCrew(assignment.role)}</span>`,
                    ]);
                    if (head && !already) {
                        const otherCrew = (event.assignments || []).filter((other) => normalizePk(other.crew?.id || other.crew) !== crewId);
                        scheduleRows.push([
                            `<div style="font-size:12px;color:#374151;"><strong>Kit to carry:</strong> ${kitLines.length ? kitLines.join(", ") : '<span style="color:#9ca3af;">No inventory assigned yet</span>'}</div>${otherCrew.length ? `<div style="font-size:11px;color:#6b7280;margin-top:3px;">Team: ${otherCrew.map((other) => `${escapeHtmlCrew(other.crew?.name || "")} (${escapeHtmlCrew(other.role)})`).join(", ")}</div>` : ""}`,
                            "",
                            "",
                            "",
                            "",
                        ]);
                    }
                }

                const subject = String(bodyData.subject || `Photography Assignment - ${booking.bookingNumber}`);
                const html = L.mailShell({
                    company,
                    title: "Crew Assignment",
                    kicker: "Shoot Schedule",
                    preheader: `Your assignment for booking ${booking.bookingNumber}.`,
                    body: `
                        ${L.paragraph(`Hi ${crewRecord.name},`)}
                        ${L.paragraph(`You are assigned to the photography booking below. Please arrive 15 minutes before your call time and keep this mail handy for venue details.`)}
                        ${L.infoGrid([
                            ["Booking No.", escapeHtmlCrew(booking.bookingNumber)],
                            ["Client", escapeHtmlCrew(booking.client?.name || "-")],
                            ["Client Contact", escapeHtmlCrew(booking.client?.phone || booking.client?.whatsappNumber || "-")],
                            ["Your Role", `<span style="text-transform:capitalize;">${[...new Set(assignments.map(({ assignment }) => assignment.role).filter(Boolean))].map(escapeHtmlCrew).join(", ") || "-"}</span>`],
                        ])}
                        ${L.sectionTitle("Your Schedule", "Events you are assigned to. Call time is when you must report.")}
                        ${L.dataTable(
                            [
                                { label: "Event" },
                                { label: "Date" },
                                { label: "Timing" },
                                { label: "Call Time" },
                                { label: "Role" },
                            ],
                            scheduleRows,
                            "No events assigned",
                        )}
                        ${isEventHead ? `<div style="margin:16px 0;padding:14px 16px;border-radius:10px;background:#eef2ff;border:1px solid #c7d2fe;font-size:13px;line-height:19px;color:#1e1b4b;"><strong>You are the Event Head.</strong> You are responsible for the crew and the inventory kit listed above. Collect all assigned items and hand them back after the event.</div>` : ""}
                        ${L.sectionTitle("Deliverables", "What the client expects from this booking.")}
                        ${L.dataTable(
                            [{ label: "Event" }, { label: "Deliverables" }],
                            (Array.isArray(booking.event) ? booking.event : [])
                                .filter((event) => (event.assignments || []).some((other) => normalizePk(other.crew?.id || other.crew) === crewId))
                                .map((event) => [escapeHtmlCrew(event.title), (event.deliverables || []).map(escapeHtmlCrew).join("<br/>") || "-"]),
                            "No deliverables listed",
                        )}
                        <div style="margin-top:24px;padding-top:16px;border-top:1px solid #e5e7eb;">
                            ${L.paragraph("Questions about the assignment? Reply to this e-mail or contact the office.", { muted: true })}
                            ${L.paragraph(`Thanks,<br/><strong>${escapeHtml(company.name)}</strong> team`, { muted: true })}
                        </div>
                    `,
                });

                const [crewMailerData] = bodyData.showPreview === true || bodyData.showPreview === "true" ? [null] : await MailerService.find(ctx, { emailFunction: "sendPhotographyCrewMail", status: true });
                if (!bodyData.showPreview && !crewMailerData) {
                    return reject({ statusCode: 400, error: { message: "sendPhotographyCrewMail mailer not configured. Add it in Settings -> Mailer." } });
                }
                if (bodyData.showPreview === true || bodyData.showPreview === "true") {
                    return resolve({ data: { preview: true, subject, html, email } });
                }

                const { data: mailResult } = await EmailService.sendEmail(ctx, {
                    email,
                    subject,
                    html,
                    host: crewMailerData.host,
                    user: crewMailerData.email,
                    password: crewMailerData.password,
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
