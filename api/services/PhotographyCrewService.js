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

const CREW_ROLES = ["photographer", "videographer", "drone", "gimbal"];

const normalizeRoles = (roles = []) => {
    if (!Array.isArray(roles)) return [];
    return [...new Set(roles.map((role) => String(role || "").trim().toLowerCase()).filter((role) => CREW_ROLES.includes(role)))];
};

module.exports = {
    find: function (ctx, filter = {}, params = {}) {
        return new Promise(async (resolve, reject) => {
            const where = { ...filter };
            const company = normalizePk(ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
            if (company) where.company = company;
            if (!where.hasOwnProperty("isDeleted")) where.isDeleted = { "!=": true };
            if (where.name && String(where.name).trim()) where.name = { contains: String(where.name).trim() };
            if (where.phone && String(where.phone).trim()) where.phone = { contains: String(where.phone).trim() };
            if (where.email && String(where.email).trim()) where.email = { contains: String(where.email).trim() };
            if (where.employmentType && String(where.employmentType).trim()) where.employmentType = String(where.employmentType).trim();

            const page = Number(params?.pagination?.page || 1) || 1;
            let limit = Number(params?.pagination?.limit || 10) || 10;
            if (String(params?.pagination?.limit || "").toLowerCase() === "all") limit = 0;

            const query = { where, sort: "createdAt DESC" };
            if (limit > 0) {
                query.skip = (page - 1) * limit;
                query.limit = limit;
            }

            try {
                const records = await PhotographyCrew.find(query).meta({ makeLikeModifierCaseInsensitive: true });
                const merged = records.map((record) => ({ ...record, roles: normalizeRoles(record.roles) }));
                if (params.totalCount) {
                    const totalCount = await PhotographyCrew.count(where).meta({ makeLikeModifierCaseInsensitive: true });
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
            if (!payload.company) payload.company = normalizePk(ctx?.session?.activeCompany?.id || ctx?.session?.activeCompany?._id);
            payload.name = String(payload.name || "").trim();
            payload.roles = normalizeRoles(payload.roles);
            payload.employmentType = ["permanent", "outsourced"].includes(String(payload.employmentType || "").trim().toLowerCase())
                ? String(payload.employmentType).trim().toLowerCase()
                : "permanent";

            if (!payload.name) return reject({ statusCode: 400, error: { message: "Crew name is required!" } });
            if (!payload.roles.length) return reject({ statusCode: 400, error: { message: "At least one role is required!" } });

            try {
                const record = await PhotographyCrew.create(payload).fetch();
                return resolve({ data: record });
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
                const record = await PhotographyCrew.findOne(where);
                if (!record) return reject({ statusCode: 404, error: { message: "Crew member not found" } });
                return resolve({ data: { ...record, roles: normalizeRoles(record.roles) } });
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
            delete payload.company;
            if (payload.hasOwnProperty("roles")) payload.roles = normalizeRoles(payload.roles);
            if (payload.hasOwnProperty("employmentType")) {
                const type = String(payload.employmentType || "").trim().toLowerCase();
                if (type && ["permanent", "outsourced"].includes(type)) payload.employmentType = type;
                else delete payload.employmentType;
            }
            if (payload.hasOwnProperty("defaultRate")) payload.defaultRate = toNumber(payload.defaultRate);

            try {
                const updated = await PhotographyCrew.updateOne(where).set(payload);
                if (!updated) return reject({ statusCode: 404, error: { message: "Crew member not found" } });
                return resolve({ data: updated });
            } catch (error) {
                return reject({ statusCode: 500, error });
            }
        });
    },
};
