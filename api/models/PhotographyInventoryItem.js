/**
 * PhotographyInventoryItem Model Schema
 */

module.exports = {
    attributes: {
        name: {
            type: "string",
            required: true,
        },
        category: {
            type: "string",
            isIn: ["camera", "lens", "drone", "gimbal", "lighting", "audio", "storage", "power", "accessory", "other"],
            defaultsTo: "other",
        },
        brand: {
            type: "string",
            allowNull: true,
        },
        model: {
            type: "string",
            allowNull: true,
        },
        serialNo: {
            type: "string",
            allowNull: true,
        },
        totalQty: {
            type: "number",
            defaultsTo: 1,
        },
        purchaseDate: {
            type: "ref",
            columnType: "datetime",
        },
        purchasePrice: {
            type: "number",
            defaultsTo: 0,
        },
        notes: {
            type: "string",
            allowNull: true,
        },
        status: {
            type: "boolean",
            defaultsTo: true,
        },
        company: {
            model: "company",
        },
        isDeleted: { type: "boolean" },
        deletedAt: { type: "ref", columnType: "datetime" },
        deletedBy: { model: "user" },
    },
};
