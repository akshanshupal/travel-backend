/**
 * Photography inventory: item catalogue + per-event kit assignment / receipt.
 * Only ADMIN and MANAGER users may hand out or take back inventory.
 */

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

const CATEGORIES = ["camera", "lens", "drone", "gimbal", "lighting", "audio", "storage", "power", "accessory", "other"];
const RECEIVE_STATUSES = ["returned", "damaged", "lost"];

const isManagerOrAdmin = (ctx) => ["ADMIN", "MANAGER"].includes(String(ctx?.session?.user?.type || "").toUpperCase());
const companyOf = (ctx) => normalizePk(ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
const userOf = (ctx) => normalizePk(ctx?.session?.user?.id || ctx?.session?.user?._id);
const managerOnly = () => ({ statusCode: 403, error: { message: "Only managers and admins can assign or receive inventory." } });

// Units of an item that are not usable right now: still handed out, or received damaged / lost.
const unavailableQtyForItems = async (company, itemIds = null) => {
    const where = { company, isDeleted: { "!=": true } };
    if (itemIds && itemIds.length) where.item = itemIds;
    const rows = await PhotographyInventoryAssignment.find({ where, select: ["item", "assignedQty", "returnedQty", "status"] });
    const map = {};
    for (const row of rows) {
        const key = normalizePk(row.item);
        if (row.status === "damaged" || row.status === "lost") {
            map[key] = toNumber(map[key]) + toNumber(row.assignedQty);
        } else {
            map[key] = toNumber(map[key]) + Math.max(0, toNumber(row.assignedQty) - toNumber(row.returnedQty));
        }
    }
    return map;
};

const withStock = (record, unavailableMap) => {
    const totalQty = toNumber(record.totalQty);
    const assignedQty = toNumber(unavailableMap[String(record.id)]);
    return { ...record, assignedQty, availableQty: Math.max(0, totalQty - assignedQty) };
};

const enrichItems = async (records = []) => {
    if (!records.length) return [];
    const unavailableMap = await unavailableQtyForItems(normalizePk(records[0].company), records.map((item) => item.id));
    return records.map((record) => withStock(record, unavailableMap));
};

const enrichAssignments = async (records = []) => {
    if (!records.length) return [];
    const itemIds = [...new Set(records.map((row) => normalizePk(row.item)))].filter(Boolean);
    const bookingIds = [...new Set(records.map((row) => normalizePk(row.booking)))].filter(Boolean);
    const headIds = [...new Set(records.map((row) => normalizePk(row.headCrew)))].filter(Boolean);
    const userIds = [...new Set(records.flatMap((row) => [normalizePk(row.assignedBy), normalizePk(row.receivedBy)]))].filter(Boolean);
    const [items, bookings, heads, users] = await Promise.all([
        itemIds.length ? PhotographyInventoryItem.find({ where: { id: itemIds }, select: ["id", "name", "category", "brand", "model", "serialNo"] }) : [],
        bookingIds.length ? PhotographyBooking.find({ where: { id: bookingIds }, select: ["id", "bookingNumber", "client", "event"] }) : [],
        headIds.length ? PhotographyCrew.find({ where: { id: headIds }, select: ["id", "name", "phone", "whatsappNumber"] }) : [],
        userIds.length ? User.find({ where: { id: userIds }, select: ["id", "name"] }) : [],
    ]);
    const clientIds = [...new Set(bookings.map((booking) => normalizePk(booking.client)))].filter(Boolean);
    const clients = clientIds.length ? await PhotographyClient.find({ where: { id: clientIds }, select: ["id", "name"] }) : [];

    const itemMap = items.reduce((acc, item) => ((acc[String(item.id)] = item), acc), {});
    const bookingMap = bookings.reduce((acc,item) => ((acc[String(item.id)] = item), acc), {});
    const headMap = heads.reduce((acc, item) => ((acc[String(item.id)] = item), acc), {});
    const userMap = users.reduce((acc, item) => ((acc[String(item.id)] = item), acc), {});
    const clientMap = clients.reduce((acc, item) => ((acc[String(item.id)] = item), acc), {});

    return records.map((row) => {
        const booking = bookingMap[normalizePk(row.booking)] || null;
        const event = (Array.isArray(booking?.event) ? booking.event : []).find((entry) => String(entry?.id || "") === String(row.eventId || ""));
        const head = headMap[normalizePk(row.headCrew)] || null;
        return {
            ...row,
            item: itemMap[normalizePk(row.item)] || { id: normalizePk(row.item), name: "Item" },
            headCrew: head || row.headCrew,
            assignedBy: userMap[normalizePk(row.assignedBy)] || row.assignedBy,
            receivedBy: userMap[normalizePk(row.receivedBy)] || row.receivedBy,
            booking: booking
                ? {
                      id: booking.id,
                      bookingNumber: booking.bookingNumber,
                      client: clientMap[normalizePk(booking.client)] || booking.client,
                      eventTitle: event?.title || row.eventTitle || "",
                      eventDate: event?.eventDate || row.eventDate || "",
                  }
                : row.booking,
        };
    });
};

module.exports = {
    CATEGORIES,
    isManagerOrAdmin,

    // ---------- Item catalogue ----------
    findItems: function (ctx, filter = {}, params = {}) {
        return new Promise(async (resolve, reject) => {
            const where = { ...filter };
            const company = companyOf(ctx);
            if (company) where.company = company;
            if (!where.hasOwnProperty("isDeleted")) where.isDeleted = { "!=": true };
            if (where.q && String(where.q).trim()) {
                const q = String(where.q).trim();
                delete where.q;
                where.or = [{ name: { contains: q } }, { brand: { contains: q } }, { model: { contains: q } }, { serialNo: { contains: q } }];
            }
            ["name", "category", "brand"].forEach((key) => {
                if (where[key] === "") delete where[key];
            });

            const page = Number(params?.pagination?.page || 1) || 1;
            let limit = Number(params?.pagination?.limit || 10) || 10;
            if (String(params?.pagination?.limit || "").toLowerCase() === "all") limit = 0;

            const query = { where, sort: "name ASC" };
            if (limit > 0) {
                query.skip = (page - 1) * limit;
                query.limit = limit;
            }

            try {
                const records = await PhotographyInventoryItem.find(query).meta({ makeLikeModifierCaseInsensitive: true });
                const merged = await enrichItems(records);
                if (params.totalCount) {
                    const totalCount = await PhotographyInventoryItem.count(where).meta({ makeLikeModifierCaseInsensitive: true });
                    return resolve({ data: merged, totalCount });
                }
                return resolve(merged);
            } catch (error) {
                return reject({ statusCode: 500, error });
            }
        });
    },

    createItem: function (ctx, data) {
        return new Promise(async (resolve, reject) => {
            const payload = { ...(data || {}) };
            payload.company = companyOf(ctx);
            payload.name = String(payload.name || "").trim();
            payload.category = CATEGORIES.includes(String(payload.category || "").toLowerCase()) ? String(payload.category).toLowerCase() : "other";
            payload.totalQty = Math.max(1, Math.round(toNumber(payload.totalQty, 1)));
            payload.purchasePrice = toNumber(payload.purchasePrice);
            payload.purchaseDate = payload.purchaseDate ? new Date(payload.purchaseDate) : null;
            payload.status = payload.status !== false;

            if (!payload.company) return reject({ statusCode: 400, error: { message: "Company is required!" } });
            if (!payload.name) return reject({ statusCode: 400, error: { message: "Item name is required!" } });

            try {
                const record = await PhotographyInventoryItem.create(payload).fetch();
                return resolve({ data: (await enrichItems([record]))[0] });
            } catch (error) {
                return reject({ statusCode: 500, error });
            }
        });
    },

    findItem: function (ctx, id) {
        return new Promise(async (resolve, reject) => {
            const where = { id, isDeleted: { "!=": true } };
            const company = companyOf(ctx);
            if (company) where.company = company;
            try {
                const record = await PhotographyInventoryItem.findOne(where);
                if (!record) return reject({ statusCode: 404, error: { message: "Inventory item not found" } });
                return resolve({ data: (await enrichItems([record]))[0] });
            } catch (error) {
                return reject(error?.statusCode ? error : { statusCode: 500, error });
            }
        });
    },

    updateItem: function (ctx, id, data) {
        return new Promise(async (resolve, reject) => {
            const where = { id, isDeleted: { "!=": true } };
            const company = companyOf(ctx);
            if (company) where.company = company;
            const payload = { ...(data || {}) };
            delete payload.company;
            delete payload.assignedQty;
            delete payload.availableQty;

            if (payload.hasOwnProperty("name")) {
                payload.name = String(payload.name || "").trim();
                if (!payload.name) return reject({ statusCode: 400, error: { message: "Item name is required!" } });
            }
            if (payload.hasOwnProperty("category")) payload.category = CATEGORIES.includes(String(payload.category || "").toLowerCase()) ? String(payload.category).toLowerCase() : "other";
            if (payload.hasOwnProperty("totalQty")) payload.totalQty = Math.max(1, Math.round(toNumber(payload.totalQty, 1)));
            if (payload.hasOwnProperty("purchasePrice")) payload.purchasePrice = toNumber(payload.purchasePrice);
            if (payload.hasOwnProperty("purchaseDate")) payload.purchaseDate = payload.purchaseDate ? new Date(payload.purchaseDate) : null;

            try {
                const current = await PhotographyInventoryItem.findOne(where);
                if (!current) return reject({ statusCode: 404, error: { message: "Inventory item not found" } });
                if (payload.hasOwnProperty("totalQty") && payload.totalQty < toNumber(current.totalQty)) {
                    const unavailableMap = await unavailableQtyForItems(current.company, [current.id]);
                    const outQty = toNumber(unavailableMap[String(current.id)]);
                    if (payload.totalQty < outQty) {
                        return reject({ statusCode: 400, error: { message: `Cannot reduce quantity below ${outQty} — that many units are still assigned to events.` } });
                    }
                }
                const updated = await PhotographyInventoryItem.updateOne(where).set(payload);
                if (!updated) return reject({ statusCode: 404, error: { message: "Inventory item not found" } });
                return resolve({ data: (await enrichItems([updated]))[0] });
            } catch (error) {
                return reject(error?.statusCode ? error : { statusCode: 500, error });
            }
        });
    },

    deleteItem: function (ctx, id) {
        return new Promise(async (resolve, reject) => {
            const where = { id, isDeleted: { "!=": true } };
            const company = companyOf(ctx);
            if (company) where.company = company;
            try {
                const current = await PhotographyInventoryItem.findOne(where);
                if (!current) return reject({ statusCode: 404, error: { message: "Inventory item not found" } });
                const unavailableMap = await unavailableQtyForItems(current.company, [current.id]);
                if (toNumber(unavailableMap[String(current.id)]) > 0) {
                    return reject({ statusCode: 400, error: { message: "Cannot delete an item that is still assigned to events. Receive all units first." } });
                }
                await PhotographyInventoryItem.updateOne(where).set({ isDeleted: true, deletedAt: new Date(), deletedBy: userOf(ctx) });
                return resolve({ data: { deleted: true } });
            } catch (error) {
                return reject(error?.statusCode ? error : { statusCode: 500, error });
            }
        });
    },

    // ---------- Assignments (hand-out / receipt) ----------
    findAssignments: function (ctx, filter = {}, params = {}) {
        return new Promise(async (resolve, reject) => {
            const where = { ...filter };
            const company = companyOf(ctx);
            if (company) where.company = company;
            if (!where.hasOwnProperty("isDeleted")) where.isDeleted = { "!=": true };
            ["booking", "item", "headCrew", "eventId"].forEach((key) => {
                if (where[key] !== undefined) where[key] = normalizePk(where[key]);
            });
            if (where.status === "all" || where.status === "") delete where.status;

            const page = Number(params?.pagination?.page || 1) || 1;
            let limit = Number(params?.pagination?.limit || 10) || 10;
            if (String(params?.pagination?.limit || "").toLowerCase() === "all") limit = 0;

            const query = { where, sort: "assignedAt DESC" };
            if (limit > 0) {
                query.skip = (page - 1) * limit;
                query.limit = limit;
            }

            try {
                const records = await PhotographyInventoryAssignment.find(query);
                const merged = await enrichAssignments(records);
                if (params.totalCount) {
                    const totalCount = await PhotographyInventoryAssignment.count(where);
                    return resolve({ data: merged, totalCount });
                }
                return resolve(merged);
            } catch (error) {
                return reject({ statusCode: 500, error });
            }
        });
    },

    /*
     * body: { booking, eventId, items: [{ item, qty, notes }] }
     * The kit always goes to the event head; one open row per item per event (qty is merged).
     */
    assign: function (ctx, data = {}) {
        return new Promise(async (resolve, reject) => {
            if (!isManagerOrAdmin(ctx)) return reject(managerOnly());
            const company = companyOf(ctx);
            const bookingId = normalizePk(data.booking);
            const eventId = String(data.eventId || "").trim();
            const lines = Array.isArray(data.items) ? data.items : [];

            if (!bookingId) return reject({ statusCode: 400, error: { message: "Booking is required" } });
            if (!eventId) return reject({ statusCode: 400, error: { message: "Event is required" } });
            if (!lines.length) return reject({ statusCode: 400, error: { message: "Select at least one item to assign" } });

            try {
                const { data: booking } = await PhotographyBookingService.findOne(ctx, bookingId);
                const event = (Array.isArray(booking.event) ? booking.event : []).find((entry) => String(entry?.id || "") === eventId);
                if (!event) return reject({ statusCode: 404, error: { message: "Event not found on this booking" } });
                const headId = normalizePk(event.head?.crew?.id || event.head?.crew);
                if (!headId) return reject({ statusCode: 400, error: { message: "Assign an event head before handing out inventory" } });

                const cleaned = [];
                for (const line of lines) {
                    const itemId = normalizePk(line?.item);
                    const qty = Math.round(toNumber(line?.qty, 0));
                    if (!itemId || qty <= 0) continue;
                    const existing = cleaned.find((entry) => entry.item === itemId);
                    if (existing) existing.qty += qty;
                    else cleaned.push({ item: itemId, qty, notes: String(line?.notes || "").trim() });
                }
                if (!cleaned.length) return reject({ statusCode: 400, error: { message: "Select at least one item with a quantity greater than 0" } });

                const items = await PhotographyInventoryItem.find({ where: { id: cleaned.map((entry) => entry.item), company, status: true, isDeleted: { "!=": true } } });
                const unavailableMap = await unavailableQtyForItems(company, cleaned.map((entry) => entry.item));
                for (const line of cleaned) {
                    const item = items.find((entry) => String(entry.id) === line.item);
                    if (!item) return reject({ statusCode: 400, error: { message: "One of the selected items is unavailable" } });
                    const available = toNumber(item.totalQty) - toNumber(unavailableMap[String(item.id)]);
                    if (line.qty > available) {
                        return reject({ statusCode: 400, error: { message: `Only ${available} unit(s) of ${item.name} available` } });
                    }
                }

                const now = new Date();
                const results = [];
                for (const line of cleaned) {
                    const open = await PhotographyInventoryAssignment.findOne({
                        where: { booking: bookingId, eventId, item: line.item, status: "assigned", isDeleted: { "!=": true } },
                    });
                    let row;
                    if (open) {
                        row = await PhotographyInventoryAssignment.updateOne({ id: open.id }).set({
                            assignedQty: toNumber(open.assignedQty) + line.qty,
                            notes: line.notes || open.notes,
                            assignedBy: userOf(ctx),
                            assignedAt: now,
                            headCrew: headId,
                        });
                    } else {
                        row = await PhotographyInventoryAssignment.create({
                            item: line.item,
                            booking: bookingId,
                            eventId,
                            eventTitle: String(event.title || ""),
                            eventDate: String(event.eventDate || ""),
                            headCrew: headId,
                            assignedBy: userOf(ctx),
                            assignedAt: now,
                            status: "assigned",
                            assignedQty: line.qty,
                            returnedQty: 0,
                            notes: line.notes,
                            company,
                        }).fetch();
                    }
                    results.push(row);
                }
                return resolve({ data: (await enrichAssignments(results.filter(Boolean))) });
            } catch (error) {
                return reject(error?.statusCode ? error : { statusCode: 500, error });
            }
        });
    },

    /*
     * body: { status: "returned" | "damaged" | "lost", returnedQty?, conditionNotes? }
     */
    receive: function (ctx, id, data = {}) {
        return new Promise(async (resolve, reject) => {
            if (!isManagerOrAdmin(ctx)) return reject(managerOnly());
            const company = companyOf(ctx);
            const where = { id, isDeleted: { "!=": true } };
            if (company) where.company = company;
            const status = String(data.status || "returned").toLowerCase();
            if (!RECEIVE_STATUSES.includes(status)) return reject({ statusCode: 400, error: { message: "Invalid receive status" } });

            try {
                const row = await PhotographyInventoryAssignment.findOne(where);
                if (!row) return reject({ statusCode: 404, error: { message: "Assignment not found" } });
                if (row.status !== "assigned") return reject({ statusCode: 400, error: { message: `This item was already marked as ${row.status}` } });

                const outstanding = Math.max(0, toNumber(row.assignedQty) - toNumber(row.returnedQty));
                let returnedQty = data.returnedQty === undefined || data.returnedQty === "" ? outstanding : Math.round(toNumber(data.returnedQty));
                if (returnedQty < 0 || returnedQty > outstanding) {
                    return reject({ statusCode: 400, error: { message: `Returned quantity must be between 0 and ${outstanding}` } });
                }
                const fullyAccounted = status !== "returned" || returnedQty === outstanding;
                const updated = await PhotographyInventoryAssignment.updateOne({ id: row.id }).set({
                    returnedQty: toNumber(row.returnedQty) + returnedQty,
                    status: fullyAccounted ? status : "assigned",
                    conditionNotes: String(data.conditionNotes || "").trim(),
                    receivedBy: userOf(ctx),
                    receivedAt: new Date(),
                });
                return resolve({ data: (await enrichAssignments([updated]))[0] });
            } catch (error) {
                return reject(error?.statusCode ? error : { statusCode: 500, error });
            }
        });
    },

    // Mark every open row of one event as received.
    receiveEvent: function (ctx, data = {}) {
        return new Promise(async (resolve, reject) => {
            if (!isManagerOrAdmin(ctx)) return reject(managerOnly());
            const company = companyOf(ctx);
            const bookingId = normalizePk(data.booking);
            const eventId = String(data.eventId || "").trim();
            if (!bookingId || !eventId) return reject({ statusCode: 400, error: { message: "Booking and event are required" } });
            try {
                const open = await PhotographyInventoryAssignment.find({ where: { booking: bookingId, eventId, status: "assigned", company, isDeleted: { "!=": true } } });
                if (!open.length) return reject({ statusCode: 400, error: { message: "No items are pending receipt for this event" } });
                const now = new Date();
                for (const row of open) {
                    await PhotographyInventoryAssignment.updateOne({ id: row.id }).set({
                        returnedQty: toNumber(row.assignedQty),
                        status: "returned",
                        receivedBy: userOf(ctx),
                        receivedAt: now,
                    });
                }
                return resolve({ data: { received: open.length } });
            } catch (error) {
                return reject(error?.statusCode ? error : { statusCode: 500, error });
            }
        });
    },

    // Put a damaged / lost unit back in the pool once it is repaired or replaced.
    markRepaired: function (ctx, id) {
        return new Promise(async (resolve, reject) => {
            if (!isManagerOrAdmin(ctx)) return reject(managerOnly());
            const company = companyOf(ctx);
            const where = { id, isDeleted: { "!=": true } };
            if (company) where.company = company;
            try {
                const row = await PhotographyInventoryAssignment.findOne(where);
                if (!row) return reject({ statusCode: 404, error: { message: "Assignment not found" } });
                if (!["damaged", "lost"].includes(row.status)) return reject({ statusCode: 400, error: { message: "Only damaged or lost units can be marked repaired" } });
                const updated = await PhotographyInventoryAssignment.updateOne({ id: row.id }).set({
                    status: "returned",
                    receivedBy: userOf(ctx),
                    receivedAt: new Date(),
                });
                return resolve({ data: (await enrichAssignments([updated]))[0] });
            } catch (error) {
                return reject(error?.statusCode ? error : { statusCode: 500, error });
            }
        });
    },

    // Take back a hand-out that was a mistake (before the event) — stock is released.
    cancelAssignment: function (ctx, id) {
        return new Promise(async (resolve, reject) => {
            if (!isManagerOrAdmin(ctx)) return reject(managerOnly());
            const company = companyOf(ctx);
            const where = { id, isDeleted: { "!=": true } };
            if (company) where.company = company;
            try {
                const row = await PhotographyInventoryAssignment.findOne(where);
                if (!row) return reject({ statusCode: 404, error: { message: "Assignment not found" } });
                if (row.status !== "assigned") return reject({ statusCode: 400, error: { message: "Only open assignments can be cancelled" } });
                await PhotographyInventoryAssignment.updateOne({ id: row.id }).set({ isDeleted: true, deletedAt: new Date(), deletedBy: userOf(ctx) });
                return resolve({ data: { deleted: true } });
            } catch (error) {
                return reject(error?.statusCode ? error : { statusCode: 500, error });
            }
        });
    },
};
