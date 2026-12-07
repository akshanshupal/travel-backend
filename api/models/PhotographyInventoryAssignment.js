/**
 * PhotographyInventoryAssignment Model Schema
 * One record = one physical unit of an item handed to an event's head.
 */

module.exports = {
    attributes: {
        item: {
            model: "photographyinventoryitem",
            required: true,
        },
        booking: {
            model: "photographybooking",
            required: true,
        },
        eventId: {
            type: "string",
            required: true,
        },
        eventTitle: {
            type: "string",
            allowNull: true,
        },
        eventDate: {
            type: "string",
            allowNull: true,
        },
        headCrew: {
            model: "photographycrew",
        },
        assignedBy: {
            model: "user",
        },
        assignedAt: {
            type: "ref",
            columnType: "datetime",
        },
        status: {
            type: "string",
            isIn: ["assigned", "returned", "damaged", "lost"],
            defaultsTo: "assigned",
        },
        assignedQty: {
            type: "number",
            defaultsTo: 1,
        },
        returnedQty: {
            type: "number",
            defaultsTo: 0,
        },
        notes: {
            type: "string",
            allowNull: true,
        },
        conditionNotes: {
            type: "string",
            allowNull: true,
        },
        receivedBy: {
            model: "user",
        },
        receivedAt: {
            type: "ref",
            columnType: "datetime",
        },
        company: {
            model: "company",
        },
        isDeleted: { type: "boolean" },
        deletedAt: { type: "ref", columnType: "datetime" },
        deletedBy: { model: "user" },
    },
};
