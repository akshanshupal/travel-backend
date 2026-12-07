module.exports = {
    _config: {
        actions: false,
        shortcuts: false,
        rest: false,
    },

    findItems: async function (req, res) {
        const filter = { ...(req.query || {}) };
        const { page, limit, totalCount } = req.query || {};
        delete filter.page;
        delete filter.limit;
        delete filter.totalCount;
        const params = {};
        if (page || limit) params.pagination = { page, limit };
        if (totalCount === true || totalCount === "true") params.totalCount = true;
        try {
            const records = await PhotographyInventoryService.findItems(req, filter, params);
            return res.json(records);
        } catch (error) {
            return res.status(error?.statusCode || 500).send(error?.error || error);
        }
    },

    createItem: async function (req, res) {
        try {
            const record = await PhotographyInventoryService.createItem(req, req.body);
            return res.json(record.data);
        } catch (error) {
            return res.status(error?.statusCode || 500).send(error?.error || error);
        }
    },

    findItem: async function (req, res) {
        if (!req.params.id) return res.badRequest("ID is missing");
        try {
            const record = await PhotographyInventoryService.findItem(req, req.params.id);
            return res.json(record.data);
        } catch (error) {
            return res.status(error?.statusCode || 500).send(error?.error || error);
        }
    },

    updateItem: async function (req, res) {
        if (!req.params.id) return res.badRequest("ID is missing");
        try {
            const record = await PhotographyInventoryService.updateItem(req, req.params.id, req.body);
            return res.json(record.data);
        } catch (error) {
            return res.status(error?.statusCode || 500).send(error?.error || error);
        }
    },

    deleteItem: async function (req, res) {
        if (!req.params.id) return res.badRequest("ID is missing");
        try {
            const record = await PhotographyInventoryService.deleteItem(req, req.params.id);
            return res.json(record.data);
        } catch (error) {
            return res.status(error?.statusCode || 500).send(error?.error || error);
        }
    },

    findAssignments: async function (req, res) {
        const filter = { ...(req.query || {}) };
        const { page, limit, totalCount } = req.query || {};
        delete filter.page;
        delete filter.limit;
        delete filter.totalCount;
        const params = {};
        if (page || limit) params.pagination = { page, limit };
        if (totalCount === true || totalCount === "true") params.totalCount = true;
        try {
            const records = await PhotographyInventoryService.findAssignments(req, filter, params);
            return res.json(records);
        } catch (error) {
            return res.status(error?.statusCode || 500).send(error?.error || error);
        }
    },

    assign: async function (req, res) {
        try {
            const record = await PhotographyInventoryService.assign(req, req.body);
            return res.json(record.data);
        } catch (error) {
            return res.status(error?.statusCode || 500).send(error?.error || error);
        }
    },

    receive: async function (req, res) {
        if (!req.params.id) return res.badRequest("ID is missing");
        try {
            const record = await PhotographyInventoryService.receive(req, req.params.id, req.body);
            return res.json(record.data);
        } catch (error) {
            return res.status(error?.statusCode || 500).send(error?.error || error);
        }
    },

    receiveEvent: async function (req, res) {
        try {
            const record = await PhotographyInventoryService.receiveEvent(req, req.body);
            return res.json(record.data);
        } catch (error) {
            return res.status(error?.statusCode || 500).send(error?.error || error);
        }
    },

    markRepaired: async function (req, res) {
        if (!req.params.id) return res.badRequest("ID is missing");
        try {
            const record = await PhotographyInventoryService.markRepaired(req, req.params.id);
            return res.json(record.data);
        } catch (error) {
            return res.status(error?.statusCode || 500).send(error?.error || error);
        }
    },

    cancelAssignment: async function (req, res) {
        if (!req.params.id) return res.badRequest("ID is missing");
        try {
            const record = await PhotographyInventoryService.cancelAssignment(req, req.params.id);
            return res.json(record.data);
        } catch (error) {
            return res.status(error?.statusCode || 500).send(error?.error || error);
        }
    },
};
