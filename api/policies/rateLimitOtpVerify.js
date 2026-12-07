/**
 * Throttles OTP verification (short-code guessing).
 */
module.exports = async function rateLimitOtpVerify(req, res, next) {
    return RateLimitService.guard("otpVerify")(req, res, next);
};
