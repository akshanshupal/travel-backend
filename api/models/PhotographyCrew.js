/**
 * PhotographyCrew Model Schema
 */

module.exports = {
    attributes: {
        name: {
            type: "string",
            required: true,
        },
        phone: {
            type: "string",
        },
        whatsappNumber: {
            type: "string",
        },
        email: {
            type: "string",
        },
        roles: {
            type: "json",
            defaultsTo: [],
        },
        employmentType: {
            type: "string",
            isIn: ["permanent", "outsourced"],
            defaultsTo: "permanent",
        },
        defaultRate: {
            type: "number",
            defaultsTo: 0,
        },
        notes: {
            type: "string",
            allowNull: true,
        },
        aadhaarDoc: {
            type: "string",
            allowNull: true,
        },
        panDoc: {
            type: "string",
            allowNull: true,
        },
        voterIdDoc: {
            type: "string",
            allowNull: true,
        },
        drivingLicenseDoc: {
            type: "string",
            allowNull: true,
        },
        company: {
            model: "company",
        },
        status: {
            type: "boolean",
            defaultsTo: true,
        },
        isDeleted: { type: "boolean" },
        deletedAt: { type: "ref", columnType: "datetime" },
        deletedBy: { model: "user" },
    },
};
