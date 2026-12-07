/**
 * Throttles OTP requests (SMS cost + abuse).
 */
module.exports = async function rateLimitOtpRequest(req, res, next) {
    return RateLimitService.guard("otpRequest")(req, res, next);
};
