'use strict';

/**
 * USTC Strangers - editable moderation lists
 * ---------------------------------------------------------------------------
 * Add or remove entries below, then restart the server. No regex knowledge is
 * needed: write words or phrases as normal text (English, Bangla Unicode, or
 * Banglish). Punctuation/spaces inside an entry are ignored by the matcher, so
 * "madar chod" also catches "madarchod", "m a d a r c h o d", etc.
 *
 * Lists:
 *   contactKeywords  social apps, sites and email providers (also catches
 *                    spaced-out variants such as "insta gram")
 *   profanity.en / .bangla / .banglish
 *       .profanity   everyday swearing / abuse
 *       .slurs       hate speech and identity-based slurs
 *       .sexual      sexual content / "oshlil kotha"
 *
 * Phone numbers and URLs/domains/emails are detected by moderation.js itself.
 * Keep entries lowercase. Avoid very short or ambiguous words that appear
 * inside normal names/words unless they are truly abusive.
 */

module.exports = {
  // Matched as flexible whole words/phrases. Domains like facebook.com are
  // caught separately by the URL detector.
  contactKeywords: [
    'fb', 'facebook', 'instagram', 'insta', 'whatsapp', 'telegram', 'snapchat',
    'twitter', 'tiktok', 'discord', 'viber', 'wechat', 'linkedin', 'reddit',
    'pinterest', 'onlyfans', 'gmail', 'yahoo', 'hotmail', 'protonmail',
    'proton mail', 'icloud', 'zoho mail'
  ],

  profanity: {
    en: {
      profanity: [
        'fuck', 'fucks', 'fucked', 'fucker', 'fuckers', 'fucking', 'fuckin',
        'motherfucker', 'motherfuckers', 'motherfucking', 'fuk', 'fuking',
        'fck', 'fcking', 'phuck', 'phucking', 'shit', 'shits', 'shitty',
        'shitting', 'bullshit', 'bitch', 'bitches', 'bitchy', 'bastard',
        'bastards', 'ass', 'asses', 'asshole', 'assholes', 'arsehole',
        'dumbass', 'jackass', 'smartass', 'dick', 'dicks', 'dickhead',
        'cock', 'cocks', 'cunt', 'cunts', 'prick', 'pricks', 'twat',
        'wanker', 'bollocks', 'piss', 'pissed', 'slut', 'sluts', 'whore',
        'whores', 'damn', 'goddamn', 'crap', 'son of a bitch', 'piece of shit'
      ],
      slurs: [
        'fag', 'fags', 'faggot', 'faggots', 'fagot', 'nigger', 'niggers',
        'nigga', 'niggas', 'chink', 'chinks', 'kike', 'kikes', 'spic',
        'spics', 'wetback', 'wetbacks', 'raghead', 'ragheads', 'towelhead',
        'towelheads', 'coon', 'coons', 'paki', 'pakis', 'tranny',
        'trannies', 'dyke', 'dykes', 'retard', 'retards', 'retarded',
        'cripple', 'cripples', 'gook', 'gooks', 'zipperhead'
      ],
      sexual: [
        'sex', 'sexual', 'sexually', 'sexy', 'sexting', 'sext', 'porn',
        'porno', 'pornography', 'pornhub', 'xvideos', 'xnxx', 'onlyfans',
        'nude', 'nudes', 'naked', 'nudity', 'boob', 'boobs', 'booby', 'tits',
        'titty', 'titties', 'breasts', 'penis', 'vagina', 'pussy', 'dick',
        'cock', 'horny', 'masturbate', 'masturbation', 'masturbating',
        'blowjob', 'blowjobs', 'handjob', 'orgasm', 'orgasms', 'cum',
        'cums', 'cumming', 'cumshot', 'erection', 'erotic', 'erotica',
        'fetish', 'bdsm', 'milf', 'hentai', 'rule34', 'xxx', 'nsfw',
        'rape', 'raped', 'raping', 'rapist', 'molest', 'molested',
        'molester', 'incest', 'pedo', 'pedophile', 'pedophilia', 'lolicon',
        'boner', 'dildo', 'vibrator', 'orgy', 'threesome', 'gangbang',
        'creampie', 'squirting', 'anal', 'anus'
      ]
    },

    bangla: {
      profanity: [
        'মাদারচোদ', 'মাদারচুদ', 'মাদারচোদা', 'চুতমারানি', 'চুতমারানী',
        'ভোদাচোদ', 'বোকাচোদা', 'বোকাচুদা', 'খানকি', 'খানকির ছেলে',
        'খানকির পোলা', 'খানকি মাগী', 'মাগী', 'মাগি', 'মাগীর', 'রান্ডি',
        'রান্ডী', 'বেশ্যা', 'বেশ্যার ছেলে', 'কুত্তার বাচ্চা', 'কুত্তা',
        'শুয়োরের বাচ্চা', 'শুয়োর', 'কামিনী', 'জারজ', 'নোংরা', 'লেউড়া',
        'লেওড়া', 'ভ্যাদা', 'ভ্যাডা', 'পোদ', 'পোদের', 'গান্ডু', 'গাঁডু',
        'নিকা', 'নিকু', 'মাকে চুদব', 'মাকে চোদব', 'মাকে চুদি', 'মাকে চোদি',
        'চুদব', 'চোদব', 'চুদবো', 'চোদবো', 'চুদলাম', 'চোদলাম', 'চুদছে',
        'চোদছে', 'চুদো', 'চোদো', 'চুদিস', 'চোদিস', 'চুদার', 'চোদার',
        'চুদির', 'চোদের', 'চুদেন', 'চোদেন'
      ],
      slurs: [
        'নিগার', 'নিগ্রো', 'চিংকি', 'মালাউন', 'কুত্তা', 'শুয়োর', 'জারজ',
        'নোংরা', 'কামিনী', 'বেশ্যা', 'খানকি', 'মাগী', 'রান্ডি'
      ],
      sexual: [
        'যৌন', 'যৌনতা', 'যৌনসঙ্গম', 'মৈথুন', 'সেক্স', 'সেক্সি', 'পর্ন',
        'পর্নোগ্রাফি', 'অশ্লীল', 'অশ্লীল কথা', 'অশ্লীল ছবি', 'নগ্ন', 'নুড',
        'নুডস', 'উলঙ্গ', 'স্তন', 'ব্রেস্ট', 'পুরুষাঙ্গ', 'যোনি', 'ভোদা',
        'ভোদাই', 'চোদা', 'চুদা', 'চোদাচুদি', 'চুদাচুদি', 'চোদন', 'চুদন',
        'হস্তমৈথুন', 'মুখমৈথুন', 'ব্লোজব', 'সেক্স চ্যাট', 'সেক্স ভিডিও',
        'নুড ছবি', 'ধর্ষণ', 'ধর্ষক', 'ধর্ষিতা', 'ইনসেস্ট', 'হেন্টাই',
        'ওয়েবক্যাম সেক্স', 'খোলামেলা ছবি', 'কাপড় খুলে', 'কাপড় খোলো'
      ]
    },

    banglish: {
      profanity: [
        'madarchod', 'madarchud', 'madarchoda', 'maderchod', 'maderchud',
        'bokachoda', 'bokachud', 'bokachuda', 'choda', 'chod', 'chud',
        'chuda', 'chudi', 'chudachudi', 'chodachudi', 'chodachod',
        'chudachud', 'chudbo', 'chodbo', 'chudlam', 'chodlam', 'chudche',
        'chodche', 'chudchi', 'chodchi', 'chudmu', 'chodmu', 'chudis',
        'chodis', 'chudar', 'chodar', 'chudir', 'chodir', 'chudini',
        'chodini', 'khanki', 'khankir', 'khankir pola', 'khankir chele',
        'khanki magi', 'magi', 'magir', 'mangir', 'randi', 'randir',
        'beshya', 'bessha', 'beshyar', 'kuttar bachcha', 'kuttar baccha',
        'kutta', 'kuttar', 'shuorer bachcha', 'shuorer baccha', 'shuor',
        'shoyorer bachcha', 'shoyor', 'gandu', 'gaandu', 'gandur', 'niku',
        'nika', 'leuda', 'lewra', 'leura', 'lowda', 'lauda', 'loda',
        'puda', 'pudar', 'pacha', 'pachar', 'pod', 'poder', 'chutmarani',
        'chudmarani', 'bhosda', 'bhosdike', 'bhosdi', 'maken chudbo',
        'make chodbo', 'make chudbo', 'make chodbo'
      ],
      slurs: [
        'malaun', 'kafir', 'chink', 'nigga', 'nigger', 'faggot', 'randi',
        'khanki', 'magi', 'beshya'
      ],
      sexual: [
        'sex', 'sexy', 'sexting', 'porn', 'porno', 'pornography', 'xxx',
        'nude', 'nudes', 'naked', 'horny', 'boobs', 'tits', 'pussy', 'dick',
        'cock', 'penis', 'vagina', 'blowjob', 'handjob', 'masturbate',
        'masturbation', 'orgasm', 'cum', 'cumming', 'rape', 'rapist',
        'incest', 'milf', 'hentai', 'onlyfans', 'oshlil', 'oshlil kotha',
        'ashlil', 'oshlil chobi', 'oshlil chobhi', 'nude pic', 'nude photo',
        'nude patha', 'nudes patha', 'choda chudi', 'chodachudi', 'maithun',
        'hastamaithun', 'jouno', 'jounota', 'jouno samporko', 'sex korte',
        'sex korbo', 'sex kori', 'putki', 'dhon', 'bhodai', 'bhoda', 'voda'
      ]
    }
  }
};
