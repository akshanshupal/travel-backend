/**
 * Photography company details — a singleton per company.
 *
 * Stored separately from the global company config so the photography brand
 * (name, logo, favicon, GST, address, location) can be edited without touching
 * the travel brand. Consumed by the photography mail/WhatsApp builders.
 */

const FIELDS = ["name", "gst", "address", "location", "logo", "favicon"];

const normalize = (payload = {}) => {
    const result = {};
    FIELDS.forEach((field) => {
        if (payload.hasOwnProperty(field)) result[field] = String(payload[field] ?? "").trim();
    });
    return result;
};

module.exports = {
    /**
     * Returns the company's photography details, or an empty-shaped record when
     * none has been saved yet (so the UI can render a blank form).
     */
    get: function (ctx) {
        return new Promise(async (resolve, reject) => {
            const company = ctx?.session?.activeCompany?.id;
            const where = { isDeleted: { "!=": true } };
            if (company) where.company = company;
            try {
                const record = await PhotographyCompanyInfo.findOne({ where });
                if (record) return resolve({ data: record });
                const blank = { name: "", gst: "", address: "", location: "", logo: "", favicon: "", isNew: true };
                return resolve({ data: blank });
            } catch (error) {
                return reject({ statusCode: 500, error });
            }
        });
    },

    /** Creates the record on first save, updates it afterwards. */
    upsert: function (ctx, data = {}) {
        return new Promise(async (resolve, reject) => {
            const company = ctx?.session?.activeCompany?.id;
            if (!company) return reject({ statusCode: 400, error: { message: "Active company is required" } });

            const payload = normalize(data);
            if (!payload.name) return reject({ statusCode: 400, error: { message: "Company name is required" } });

            try {
                const existing = await PhotographyCompanyInfo.findOne({ where: { company, isDeleted: { "!=": true } } });
                if (existing) {
                    const updated = await PhotographyCompanyInfo.updateOne({ id: existing.id }).set(payload);
                    return resolve({ data: updated });
                }
                const created = await PhotographyCompanyInfo.create({ ...payload, company }).fetch();
                return resolve({ data: created });
            } catch (error) {
                return reject({ statusCode: 500, error });
            }
        });
    },
};
