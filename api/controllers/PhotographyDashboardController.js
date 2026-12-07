module.exports = {
    _config: {
        actions: false,
        shortcuts: false,
        rest: false,
    },

    summary: async function (req, res) {
        try {
            const record = await PhotographyDashboardService.summary(req, req.query || {});
            return res.json(record.data);
        } catch (error) {
            return res.status(error?.statusCode || 500).send(error?.error || error);
        }
    },
};
