/**
 * Throttles credential guessing on the login endpoint.
 * Sails requires each policy file to export a single function.
 */
module.exports = async function rateLimitSignin(req, res, next) {
    return RateLimitService.guard("signin")(req, res, next);
};
