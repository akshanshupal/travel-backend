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

const resolvePaymentStatus = (pendingAmount, basePendingAmount = null) => {
    if (pendingAmount < 0) return "extra";
    if (pendingAmount === 0) return "paid";
    if (pendingAmount > 0) {
        if (basePendingAmount !== null && pendingAmount >= basePendingAmount) return "pending";
        return "partial";
    }
    return "pending";
};

const updateBookingPending = async (bookingId, deltaAmount = 0) => {
    const booking = await PhotographyBooking.findOne({ id: bookingId, isDeleted: { "!=": true } });
    if (!booking) return null;
    const nextPending = toNumber(booking.pendingAmount) - toNumber(deltaAmount);
    const basePending = toNumber(booking.totalAmount) - toNumber(booking.tokenAmount);
    const paymentStatus = resolvePaymentStatus(nextPending, basePending);
    return await PhotographyBooking.updateOne({ id: booking.id }).set({ pendingAmount: nextPending, paymentStatus });
};

const enrichPayments = async (records = []) => {
    const bookingIds = [...new Set(records.map((item) => normalizePk(item.photographyBooking)))].filter(Boolean);
    const clientIds = [...new Set(records.map((item) => normalizePk(item.client)).filter(Boolean))];
    const agentIds = [...new Set(records.map((item) => normalizePk(item.agent)).filter(Boolean))];
    const paymentStoreIds = [...new Set(records.map((item) => normalizePk(item.paymentStore)).filter(Boolean))];

    const [bookings, clients, agents, paymentStores] = await Promise.all([
        bookingIds.length ? PhotographyBooking.find({ where: { id: bookingIds }, select: ["id", "bookingNumber", "totalAmount", "pendingAmount"] }) : [],
        clientIds.length ? PhotographyClient.find({ where: { id: clientIds } }) : [],
        agentIds.length ? User.find({ where: { id: agentIds }, select: ["id", "name", "email", "mobile", "type"] }) : [],
        paymentStoreIds.length ? PaymentStore.find({ where: { id: paymentStoreIds } }) : [],
    ]);

    const bookingMap = bookings.reduce((acc, item) => {
        acc[String(item.id)] = item;
        return acc;
    }, {});
    const clientMap = clients.reduce((acc, item) => {
        acc[String(item.id)] = item;
        return acc;
    }, {});
    const agentMap = agents.reduce((acc, item) => {
        acc[String(item.id)] = item;
        return acc;
    }, {});
    const paymentStoreMap = paymentStores.reduce((acc, item) => {
        acc[String(item.id)] = item;
        return acc;
    }, {});

    return records.map((record) => ({
        ...record,
        photographyBooking: bookingMap[normalizePk(record.photographyBooking)] || record.photographyBooking,
        client: clientMap[normalizePk(record.client)] || record.client,
        agent: agentMap[normalizePk(record.agent)] || record.agent,
        paymentStore: paymentStoreMap[normalizePk(record.paymentStore)] || record.paymentStore,
    }));
};

module.exports = {
    find: function (ctx, filter = {}, params = {}) {
        return new Promise(async (resolve, reject) => {
            const where = { ...filter };
            const company = normalizePk(ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
            if (company) where.company = company;
            if (!where.hasOwnProperty("isDeleted")) where.isDeleted = { "!=": true };
            if (where.photographyBooking) where.photographyBooking = normalizePk(where.photographyBooking);
            if (where.client) where.client = normalizePk(where.client);
            if (where.agent) where.agent = normalizePk(where.agent);
            if (where.from || where.to) {
                const dateFilter = {};
                if (where.from) dateFilter[">="] = sails.dayjs(where.from).startOf("day").toDate();
                if (where.to) dateFilter["<="] = sails.dayjs(where.to).endOf("day").toDate();
                where.paymentDate = dateFilter;
                delete where.from;
                delete where.to;
            }

            const page = Number(params?.pagination?.page || 1) || 1;
            let limit = Number(params?.pagination?.limit || 10) || 10;
            if (String(params?.pagination?.limit || "").toLowerCase() === "all") limit = 0;

            const query = { where, sort: "createdAt DESC" };
            if (limit > 0) {
                query.skip = (page - 1) * limit;
                query.limit = limit;
            }

            try {
                const records = await PhotographyPayment.find(query);
                const merged = await enrichPayments(records);
                if (params.totalCount) {
                    const totalCount = await PhotographyPayment.count(where);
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
            payload.photographyBooking = normalizePk(payload.photographyBooking);
            payload.company = normalizePk(payload.company || ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
            payload.amount = toNumber(payload.amount);
            payload.paymentStore = payload.paymentStore ? normalizePk(payload.paymentStore) : null;
            payload.paymentDate = payload.paymentDate ? new Date(payload.paymentDate) : new Date();
            payload.remarks = String(payload.remarks || "");

            // Ledger direction: credits are client money in, debits are service money out.
            // Default to a credit so existing callers keep working unchanged.
            const paymentTo = payload.paymentTo === "paymentForService" ? "paymentForService" : "paymentToCompany";
            payload.paymentTo = paymentTo;
            payload.paymentType = paymentTo === "paymentForService" ? "Dr" : "Cr";
            const isCredit = payload.paymentType === "Cr";

            if (!payload.photographyBooking) return reject({ statusCode: 400, error: { message: "Booking is required!" } });
            if (!payload.company) return reject({ statusCode: 400, error: { message: "Company is required!" } });
            if (!payload.amount || payload.amount <= 0) return reject({ statusCode: 400, error: { message: "Amount should be greater than 0" } });

            try {
                const booking = await PhotographyBooking.findOne({ id: payload.photographyBooking, isDeleted: { "!=": true } });
                if (!booking) return reject({ statusCode: 404, error: { message: "Booking not found" } });
                // Only client payments are capped by what is still owed; a debit is an
                // outgoing expense and does not reduce the booking balance.
                if (isCredit && toNumber(payload.amount) > toNumber(booking.pendingAmount)) {
                    return reject({ statusCode: 400, error: { message: "Payment amount cannot be greater than pending amount" } });
                }
                if (payload.paymentStore) {
                    const paymentStore = await PaymentStore.findOne({
                        id: payload.paymentStore,
                        company: payload.company,
                        module: "photography",
                    });
                    if (!paymentStore) {
                        return reject({ statusCode: 400, error: { message: "Invalid photography payment store selected" } });
                    }
                }

                payload.client = normalizePk(payload.client || booking.client);
                payload.agent = normalizePk(payload.agent || booking.agent);

                await sails.redis.setnx("photography:payment:receipt:seq", 90000);
                const receiptSeq = await sails.redis.incr(`photography:payment:receipt:seq:${payload.company}`);
                const prefix = String(ctx?.session?.activeCompany?.paymentReceiptPrefix || "TZ");
                payload.receiptNo = payload.receiptNo || `${prefix}PH${String(receiptSeq).padStart(6, "0")}`;

                const created = await PhotographyPayment.create(payload).fetch();
                // Only money received from the client reduces what is still owed.
                if (isCredit) await updateBookingPending(booking.id, created.amount);
                return resolve({ data: created });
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
                const record = await PhotographyPayment.findOne(where);
                if (!record) return reject({ statusCode: 404, error: { message: "Payment not found" } });
                const [merged] = await enrichPayments([record]);
                return resolve({ data: merged });
            } catch (error) {
                return reject({ statusCode: 500, error });
            }
        });
    },

    /**
     * Per-booking ledger + profit.
     *
     * Credits are client receipts, debits are service payouts, and profit is Cr − Dr —
     * the same convention the travel booking payments use.
     */
    profitSummary: function (ctx, filter = {}) {
        return new Promise(async (resolve, reject) => {
            const where = { isDeleted: { "!=": true } };
            const company = normalizePk(ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
            if (company) where.company = company;
            if (filter.photographyBooking) where.photographyBooking = normalizePk(filter.photographyBooking);

            try {
                const records = await PhotographyPayment.find({ where });
                const byBooking = new Map();
                for (const record of records) {
                    const bookingId = normalizePk(record.photographyBooking);
                    if (!bookingId) continue;
                    const entry = byBooking.get(bookingId) || { bookingId, credit: 0, debit: 0, creditCount: 0, debitCount: 0 };
                    // Legacy rows predate paymentType; treat them as client credits.
                    if (record.paymentType === "Dr") {
                        entry.debit += toNumber(record.amount);
                        entry.debitCount += 1;
                    } else {
                        entry.credit += toNumber(record.amount);
                        entry.creditCount += 1;
                    }
                    byBooking.set(bookingId, entry);
                }
                const data = [...byBooking.values()].map((entry) => ({
                    ...entry,
                    profit: entry.credit - entry.debit,
                }));
                const summary = data.reduce(
                    (acc, entry) => ({
                        AllCrPayment: acc.AllCrPayment + entry.credit,
                        AllDrPayment: acc.AllDrPayment + entry.debit,
                        AllProfit: acc.AllProfit + entry.profit,
                    }),
                    { AllCrPayment: 0, AllDrPayment: 0, AllProfit: 0 },
                );
                return resolve({ data, summary });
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
            if (payload.hasOwnProperty("amount")) payload.amount = toNumber(payload.amount);
            if (payload.paymentDate) payload.paymentDate = new Date(payload.paymentDate);
            if (payload.paymentStore) payload.paymentStore = normalizePk(payload.paymentStore);

            try {
                const oldRecord = await PhotographyPayment.findOne(where);
                if (!oldRecord) return reject({ statusCode: 404, error: { message: "Payment not found" } });
                const booking = await PhotographyBooking.findOne({ id: oldRecord.photographyBooking, isDeleted: { "!=": true } });
                if (!booking) return reject({ statusCode: 404, error: { message: "Booking not found" } });

                if (payload.hasOwnProperty("amount")) {
                    const diff = toNumber(payload.amount) - toNumber(oldRecord.amount);
                    if (diff > 0 && diff > toNumber(booking.pendingAmount)) {
                        return reject({ statusCode: 400, error: { message: "Updated amount exceeds pending amount" } });
                    }
                }
                if (payload.paymentStore) {
                    const paymentStore = await PaymentStore.findOne({
                        id: payload.paymentStore,
                        company,
                        module: "photography",
                    });
                    if (!paymentStore) {
                        return reject({ statusCode: 400, error: { message: "Invalid photography payment store selected" } });
                    }
                }

                const updated = await PhotographyPayment.updateOne(where).set(payload);
                if (!updated) return reject({ statusCode: 404, error: { message: "Payment not found" } });
                const adjustment = toNumber(updated.amount) - toNumber(oldRecord.amount);
                if (adjustment !== 0) await updateBookingPending(oldRecord.photographyBooking, adjustment);
                return resolve({ data: updated });
            } catch (error) {
                return reject({ statusCode: 500, error });
            }
        });
    },

    deleteOne: function (ctx, id) {
        return new Promise(async (resolve, reject) => {
            const where = { id, isDeleted: { "!=": true } };
            const company = normalizePk(ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
            if (company) where.company = company;
            try {
                const oldRecord = await PhotographyPayment.findOne(where);
                if (!oldRecord) return reject({ statusCode: 404, error: { message: "Payment not found" } });
                await PhotographyPayment.updateOne(where).set({
                    isDeleted: true,
                    deletedAt: new Date(),
                    deletedBy: normalizePk(ctx?.session?.user?.id || ctx?.session?.user?._id),
                });
                await updateBookingPending(oldRecord.photographyBooking, -toNumber(oldRecord.amount));
                return resolve({ data: { deleted: true } });
            } catch (error) {
                return reject({ statusCode: 500, error });
            }
        });
    },

    getReceipt: function (ctx, id) {
        return new Promise(async (resolve, reject) => {
            try {
                const { data: payment } = await this.findOne(ctx, id);
                const [companyConfig] = await CompanyconfigService.find(ctx, {}, { populate: ["company"], pagination: { limit: 1 }, select: ["company", "address", "logo", "email"] });
                return resolve({ data: { payment: payment || {}, companyConfig: companyConfig || {} } });
            } catch (error) {
                return reject(error?.statusCode ? error : { statusCode: 500, error });
            }
        });
    },

    sendReceiptMail: function (ctx, id, bodyData = {}) {
        return new Promise(async (resolve, reject) => {
            try {
                const { data: payment } = await this.findOne(ctx, id);
                const booking = payment.photographyBooking;

                const email = String(bodyData.email || payment.client?.email || "").trim();
                if (!email) return reject({ statusCode: 400, error: { message: "Email is required" } });


                const L = PhotographyMailLayoutService;
                const escapeHtml = L.escapeHtml;
                // Photography brand details (More → Company Info), falling back to company config.
                const company = await L.resolvePhotographyCompany(ctx);
                const paidSoFar = Math.max(0, toNumber(booking?.totalAmount) - toNumber(booking?.pendingAmount));
                const balance = toNumber(booking?.pendingAmount);

                const subject = String(bodyData.subject || `Payment Receipt ${payment.receiptNo || ""} - ${booking?.bookingNumber || ""}`.trim());
                const html = L.mailShell({
                    company,
                    title: "Payment Receipt",
                    kicker: "Photography Services",
                    preheader: `We have received ${L.INR(payment.amount)} against booking ${booking?.bookingNumber || ""}.`,
                    body: `
                        ${L.paragraph(`Dear ${escapeHtml(payment.client?.name || "Customer")},`)}
                        ${L.paragraph(`Thank you! We have received your payment of <strong>${L.INR(payment.amount)}</strong> against booking <strong>${escapeHtml(booking?.bookingNumber || "-")}</strong>. Your receipt details are below.`)}
                        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:16px 0;">
                            <tr>
                                <td style="background-color:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:16px 18px;">
                                    <div style="font-size:11px;line-height:15px;color:#047857;text-transform:uppercase;letter-spacing:0.08em;font-weight:700;">Amount Received</div>
                                    <div style="font-size:28px;line-height:34px;font-weight:800;color:#065f46;">${L.INR(payment.amount)}</div>
                                    <div style="font-size:12px;line-height:17px;color:#047857;margin-top:2px;">on ${L.formatDateTime(payment.paymentDate)}</div>
                                </td>
                            </tr>
                        </table>
                        ${L.infoGrid([
                            ["Receipt No.", `<strong>${escapeHtml(payment.receiptNo || "-")}</strong>`],
                            ["Payment Date", L.formatDateTime(payment.paymentDate)],
                            ["Booking No.", escapeHtml(booking?.bookingNumber || "-")],
                            ["Payment Mode", escapeHtml(payment.paymentStore?.title || "N/A")],
                            ["Received From", escapeHtml(payment.client?.name || "-")],
                            ["Recorded By", escapeHtml(payment.agent?.name || "-")],
                        ])}
                        ${L.sectionTitle("Booking Payment Summary")}
                        ${L.totalsTable([
                            ["Total Amount", L.INR(booking?.totalAmount)],
                            ["Paid Till Date", L.INR(paidSoFar)],
                            ["Balance Due", L.INR(balance), balance > 0],
                        ])}
                        ${balance > 0 ? `<div style="display:inline-block;margin-top:8px;padding:8px 14px;border-radius:8px;background:#fff7ed;border:1px solid #fed7aa;font-size:12px;color:#9a3412;font-weight:600;">Balance of ${L.INR(balance)} is due</div>` : `<div style="display:inline-block;margin-top:8px;padding:8px 14px;border-radius:8px;background:#ecfdf5;border:1px solid #a7f3d0;font-size:12px;color:#065f46;font-weight:600;">Booking fully paid — thank you!</div>`}
                        ${payment.remarks ? `<div style="margin-top:16px;font-size:12px;color:#6b7280;">Remarks: ${escapeHtml(payment.remarks)}</div>` : ""}
                        <div style="margin-top:24px;padding-top:16px;border-top:1px solid #e5e7eb;">
                            ${L.paragraph("This e-mail is your payment receipt. Please keep it for your records.", { muted: true })}
                            ${L.paragraph(`Warm regards,<br/><strong>${escapeHtml(company.name)}</strong> team`, { muted: true })}
                        </div>
                    `,
                });

                const [mailerData] = bodyData.showPreview === true || bodyData.showPreview === "true" ? [null] : await MailerService.find(ctx, { emailFunction: "sendPhotographyReceiptMail", status: true });
                if (!bodyData.showPreview && !mailerData) {
                    return reject({ statusCode: 400, error: { message: "sendPhotographyReceiptMail mailer not configured. Add it in Settings -> Mailer." } });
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
                        emailFunction: "sendPhotographyReceiptMail",
                        primaryModel: "photographypayment",
                        modelId: String(payment.id),
                        sendBy: normalizePk(ctx?.session?.user?.id || ctx?.session?.user?._id),
                    });
                } catch (logError) {
                    sails.log.error("Failed to log photography receipt mail", logError);
                }

                return resolve({ data: { message: mailResult?.message || "Email sent successfully!", email } });
            } catch (error) {
                return reject(error?.statusCode ? error : { statusCode: 500, error });
            }
        });
    },
};
