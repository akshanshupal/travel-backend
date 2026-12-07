/**
 * Policy Mappings
 * (sails.config.policies)
 *
 * Policies are simple functions which run **before** your actions.
 *
 * For more information on configuring policies, check out:
 * https://sailsjs.com/docs/concepts/policies
 */

const PackageController = require("../api/controllers/PackageController");
const Itinerary = require("../api/models/Itinerary");


module.exports.policies = {

  /***************************************************************************
  *                                                                          *
  * Default policy for all controllers and actions, unless overridden.       *
  * (`true` allows public access)                                            *
  *                                                                          *
  ***************************************************************************/

  '*': ['isAuthenticated', 'hasPermission'],

  AuthController: {
    signin: true,
    signout: true,
    refreshToken: true,
    health: true,
    getApiVersion: true,
  },
  OtpAuthController: {
    requestOtp: true,
    verifyOtp: true,
  },

  CompanyController: {
    '*' : true
  },
  userController: {
    'create' : true
  },
  fileNewController: {
    'download' : true
  },
  FileController: {
    uploadFile: ['isAuthenticated']
  },
  SavedItineraryController: {
    'findOne' : true
  },
  HotelImageController: {
    'find' : true
  },
  HotelController: {
    'findOne' : true
  },
  hotelInfoController: {
    'find' : true
  },
  PackageController:{
    'find' : true,
    'findOne' : true,
    'findByUrl' : true
  },
  PackageTagController: {
    'find' : true,
    'findOne' : true,
  },
  PackageTypeController: {
    'find' : true,
    'findOne' : true,
  },
  LocationController: {
    'find' : true,
    'findOne' : true,
  },
  PackageVoucherController :{
    'find' : true,
    'findOne' : true,
    // "getReceipt" : true
  },
  PaymentsController:{
    "getReceipt" : true,
  },

  EnquiryController: {
    create: true
  },
  PhotographyClientController: {
    '*': ['isAuthenticated']
  },
  PhotographyEstimateController: {
    '*': ['isAuthenticated']
  },
  PhotographyBookingController: {
    '*': ['isAuthenticated']
  },
  PhotographyPaymentController: {
    '*': ['isAuthenticated']
  },
  PhotographyDeliverableController: {
    '*': ['isAuthenticated']
  },
  PhotographyCrewController: {
    '*': ['isAuthenticated']
  },
  PhotographyInventoryController: {
    '*': ['isAuthenticated']
  },
  DialController: {
    '*': ['isAuthenticated']
  },

  CampaignLogController: {
    '*': ['isAuthenticated']
  },
  LeadLogController: {
    '*': ['isAuthenticated']
  },
  DataController: {
    '*': ['isAuthenticated']
  }

};
