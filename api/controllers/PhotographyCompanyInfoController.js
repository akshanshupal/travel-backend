module.exports = {
    _config: {
        actions: false,
        shortcuts: false,
        rest: false,
    },

    get: async function (req, res) {
        try {
            const record = await PhotographyCompanyInfoService.get(req);
            return res.json(record.data);
        } catch (error) {
            return res.status(error?.statusCode || 500).send(error?.error || error);
        }
    },

    upsert: async function (req, res) {
        try {
            const record = await PhotographyCompanyInfoService.upsert(req, req.body);
            return res.json(record.data);
        } catch (error) {
            return res.status(error?.statusCode || 500).send(error?.error || error);
        }
    },
};
