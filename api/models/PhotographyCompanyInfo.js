/**
 * Photography-specific company details.
 *
 * Deliberately separate from the global company config: photography has its own
 * brand (name, logo, favicon, GST, address, location) used in the photography
 * e-mails and WhatsApp messages, and it must not overwrite the travel brand.
 */
module.exports = {
    attributes: {
        name: { type: "string" },
        gst: { type: "string" },
        address: { type: "string" },
        location: { type: "string" },
        logo: { type: "string" },
        favicon: { type: "string" },
        company: { model: "company" },
        isDeleted: { type: "boolean" },
        deletedAt: { type: "ref", columnType: "datetime" },
        deletedBy: { model: "user" },
    },
};
