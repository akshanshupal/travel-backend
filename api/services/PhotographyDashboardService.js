/**
 * Photography dashboard aggregates.
 *
 * One call returns every figure the dashboard needs so the page does not fan out
 * into a dozen requests. All money is in INR; "credit" is client revenue and
 * "debit" is service payout, so profit = credit − debit.
 */

const toNumber = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
};

const normalizePk = (value) => {
    if (!value) return "";
    if (typeof value === "object") return String(value.id ?? value._id ?? "");
    return String(value);
};

/** ISO date key (YYYY-MM-DD) used to group by day. */
const dateKey = (value) => {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${date.getFullYear()}-${month}-${day}`;
};

/** Inclusive list of the last `days` date keys, oldest first. */
const recentKeys = (days) => {
    const keys = [];
    const cursor = new Date();
    cursor.setHours(0, 0, 0, 0);
    cursor.setDate(cursor.getDate() - (days - 1));
    for (let i = 0; i < days; i++) {
        keys.push(dateKey(cursor));
        cursor.setDate(cursor.getDate() + 1);
    }
    return keys;
};

module.exports = {
    summary: function (ctx, params = {}) {
        return new Promise(async (resolve, reject) => {
            const company = normalizePk(ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
            const days = Math.min(Math.max(toNumber(params.days) || 30, 7), 180);

            const scoped = { isDeleted: { "!=": true } };
            if (company) scoped.company = company;

            try {
                const [bookings, payments, estimates, crew, inventory] = await Promise.all([
                    PhotographyBooking.find({ where: scoped }),
                    PhotographyPayment.find({ where: scoped }),
                    PhotographyEstimate.find({ where: scoped }),
                    PhotographyCrew.find({ where: scoped }),
                    PhotographyInventoryItem.find({ where: scoped }),
                ]);

                /* ---------- Revenue / profit ledger ---------- */
                let credit = 0;
                let debit = 0;
                const paymentsByDay = new Map();
                for (const payment of payments) {
                    const amount = toNumber(payment.amount);
                    const isDebit = payment.paymentType === "Dr";
                    if (isDebit) debit += amount;
                    else credit += amount;

                    const key = dateKey(payment.paymentDate || payment.createdAt);
                    if (!key) continue;
                    const bucket = paymentsByDay.get(key) || { credit: 0, debit: 0 };
                    if (isDebit) bucket.debit += amount;
                    else bucket.credit += amount;
                    paymentsByDay.set(key, bucket);
                }

                /* ---------- Bookings ---------- */
                let totalBookingValue = 0;
                let pendingAmount = 0;
                let fullyPaid = 0;
                let partial = 0;
                let unpaid = 0;
                const bookingStatus = { paid: 0, partial: 0, pending: 0 };

                for (const booking of bookings) {
                    totalBookingValue += toNumber(booking.totalAmount);
                    const pending = toNumber(booking.pendingAmount);
                    pendingAmount += pending;
                    const total = toNumber(booking.totalAmount);
                    const token = toNumber(booking.tokenAmount);
                    const status = String(booking.paymentStatus || "").toLowerCase();

                    if (pending <= 0) {
                        fullyPaid += 1;
                        bookingStatus.paid += 1;
                    } else if (token > 0 || pending < total) {
                        partial += 1;
                        bookingStatus.partial += 1;
                    } else {
                        unpaid += 1;
                        bookingStatus.pending += 1;
                    }
                    if (status === "paid") { /* already counted above */ }
                }

                /* ---------- Events (date-wise) ---------- */
                const upcoming = [];
                const todayKey = dateKey(new Date());
                let eventsTotal = 0;
                let eventsUpcoming = 0;
                let crewSlotsRequired = 0;
                let crewSlotsFilled = 0;
                let eventsShortCrewed = 0;
                const eventsByMonth = new Map();

                const CREW_ROLES = ["photographer", "videographer"];

                for (const booking of bookings) {
                    const events = Array.isArray(booking.event) ? booking.event : [];
                    for (const event of events) {
                        eventsTotal += 1;
                        const key = dateKey(event.eventDate);
                        if (!key) continue;

                        if (key >= todayKey) {
                            eventsUpcoming += 1;
                            upcoming.push({
                                bookingId: String(booking.id),
                                bookingNumber: String(booking.bookingNumber || ""),
                                clientName: String(booking.client?.name || ""),
                                title: String(event.title || ""),
                                date: String(event.eventDate || ""),
                                dateKey: key,
                                timing: String(event.timing || event.startTime || ""),
                            });
                        }

                        const month = key.slice(0, 7);
                        eventsByMonth.set(month, (eventsByMonth.get(month) || 0) + 1);

                        const requirements = event.requirements || {};
                        const assignments = Array.isArray(event.assignments) ? event.assignments : [];
                        let short = false;
                        for (const role of CREW_ROLES) {
                            const need = toNumber(requirements[role]);
                            if (need <= 0) continue;
                            const have = assignments.filter((a) => String(a.role) === role).length;
                            crewSlotsRequired += need;
                            crewSlotsFilled += Math.min(have, need);
                            if (have < need) short = true;
                        }
                        if (short) eventsShortCrewed += 1;
                    }
                }

                upcoming.sort((a, b) => a.dateKey.localeCompare(b.dateKey));

                /* ---------- Estimates ---------- */
                let estimateValue = 0;
                let converted = 0;
                for (const estimate of estimates) {
                    estimateValue += toNumber(estimate.grandTotal);
                    if (estimate.booking) converted += 1;
                }

                /* ---------- Inventory ---------- */
                let inventoryUnits = 0;
                let inventoryOut = 0;
                for (const item of inventory) {
                    inventoryUnits += toNumber(item.totalQty);
                }
                try {
                    const assignments = await PhotographyInventoryAssignment.find({
                        where: { company, status: "assigned", isDeleted: { "!=": true } },
                    });
                    inventoryOut = assignments.reduce((sum, row) => sum + toNumber(row.assignedQty), 0);
                } catch {
                    inventoryOut = 0;
                }

                /* ---------- Trend series ---------- */
                const keys = recentKeys(days);
                const revenueTrend = {
                    labels: keys,
                    credit: keys.map((key) => paymentsByDay.get(key)?.credit || 0),
                    debit: keys.map((key) => paymentsByDay.get(key)?.debit || 0),
                };

                const monthKeys = [...eventsByMonth.keys()].sort().slice(-6);

                return resolve({
                    data: {
                        range: { days, from: keys[0], to: keys[keys.length - 1] },
                        money: {
                            credit,
                            debit,
                            profit: credit - debit,
                            totalBookingValue,
                            pendingAmount,
                            estimateValue,
                        },
                        bookings: {
                            total: bookings.length,
                            fullyPaid,
                            partial,
                            unpaid,
                            status: bookingStatus,
                        },
                        events: {
                            total: eventsTotal,
                            upcoming: eventsUpcoming,
                            shortCrewed: eventsShortCrewed,
                            crewSlotsRequired,
                            crewSlotsFilled,
                            crewCoverage: crewSlotsRequired ? Math.round((crewSlotsFilled / crewSlotsRequired) * 100) : 100,
                            byMonth: {
                                labels: monthKeys,
                                counts: monthKeys.map((key) => eventsByMonth.get(key) || 0),
                            },
                        },
                        estimates: {
                            total: estimates.length,
                            converted,
                            conversionRate: estimates.length ? Math.round((converted / estimates.length) * 100) : 0,
                        },
                        crew: { total: crew.length },
                        inventory: {
                            items: inventory.length,
                            units: inventoryUnits,
                            unitsOut: inventoryOut,
                            utilization: inventoryUnits ? Math.round((inventoryOut / inventoryUnits) * 100) : 0,
                        },
                        revenueTrend,
                        upcoming: upcoming.slice(0, 8),
                    },
                });
            } catch (error) {
                return reject({ statusCode: 500, error });
            }
        });
    },
};
