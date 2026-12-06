module.exports = {
    attributes: {
        name: {
            type: "string",
            required: true,
        },
        phone: {
            type: "string",
            required: true,
        },
        whatsappNumber: {
            type: "string",
        },
        email: {
            type: "string",
        },
        address: {
            type: "string",
            required: true,
        },
        company: {
            model: "company",
        },
        isDeleted: { type: "boolean" },
        deletedAt: { type: "ref", columnType: "datetime" },
        deletedBy: { model: "user" },
    },
};
