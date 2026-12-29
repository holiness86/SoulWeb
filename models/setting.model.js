const mongoose = require('mongoose');
const { brandDefaults } = require('../controllers/brand-copy');

// Singleton pattern — only one document exists in this collection
const settingSchema = new mongoose.Schema({
  siteName:    { type: String, default: 'سُل وب' },
  siteUrl:     { type: String },
  footerText: { type: String, default: brandDefaults.footerText },
  aboutIntro: { type: String, default: brandDefaults.aboutIntro },
  aboutText: { type: String, default: brandDefaults.aboutText },
  logo:        { type: String },
  favicon:     { type: String },
  banners: [{
    url: { type: String, required: true },
    name: { type: String, default: '' },
    alt: { type: String, default: '' },
    page: { type: String, enum: ['about', 'home', 'services', 'contact'], default: 'about' }
  }],
  email:       { type: String },
  phone:       { type: String },
  address:     { type: String },
  socialLinks: {
    instagram: { type: String },
    telegram:  { type: String },
    linkedin:  { type: String },
    github:    { type: String }
  },
  seo: {
    metaTitle:       { type: String },
    metaDescription: { type: String },
    keywords:        [{ type: String }]
  },
  smtp: {
    host:     { type: String },
    port:     { type: Number },
    user:     { type: String },
    pass:     { type: String, select: false }
  }
}, { timestamps: true });

module.exports = mongoose.model('Setting', settingSchema);
