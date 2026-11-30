/**
 * Indian states and union territories with their GST state codes, district headquarters and larger towns. Maintained by hand
 * and bundled with the app (no external lookup). It is a suggestion list, not a census of every town: every state and city field also accepts typed text.
 */
export interface IndianState {
  name: string;
  /** GST state code. */
  code: string;
  type: "STATE" | "UT";
  cities: string[];
}

const list = (type: IndianState["type"], name: string, code: string, cities: string): IndianState => ({ name, code, type, cities: cities.split(",") });
const st = (name: string, code: string, cities: string) => list("STATE", name, code, cities);
const ut = (name: string, code: string, cities: string) => list("UT", name, code, cities);

export const INDIAN_STATES: IndianState[] = [
  st("Andhra Pradesh", "37", "Adoni,Amalapuram,Amaravati,Anakapalli,Anantapur,Bapatla,Bhimavaram,Chilakaluripet,Chirala,Chittoor,Dharmavaram,Eluru,Gudivada,Guntakal,Guntur,Hindupur,Kadapa,Kakinada,Kavali,Kurnool,Machilipatnam,Madanapalle,Mangalagiri,Markapur,Nandyal,Narasaraopet,Narsipatnam,Nellore,Ongole,Palakollu,Parvathipuram,Piduguralla,Proddatur,Puttaparthi,Rajahmundry,Rayachoti,Sattenapalle,Srikakulam,Srikalahasti,Tadepalligudem,Tadipatri,Tanuku,Tenali,Tirupati,Vijayawada,Visakhapatnam,Vizianagaram"),
  st("Arunachal Pradesh", "12", "Aalo,Along,Anini,Basar,Bomdila,Changlang,Daporijo,Hawai,Itanagar,Jang,Khonsa,Koloriang,Longding,Naharlagun,Namsai,Pangin,Pasighat,Roing,Seppa,Tawang,Tezu,Yingkiong,Ziro"),
  st("Assam", "18", "Barpeta,Biswanath Chariali,Bongaigaon,Dhemaji,Dhubri,Dibrugarh,Diphu,Goalpara,Golaghat,Guwahati,Haflong,Hailakandi,Hamren,Hojai,Jorhat,Kajalgaon,Karimganj,Kokrajhar,Lumding,Majuli,Mangaldoi,Morigaon,Mushalpur,Nagaon,Nalbari,North Lakhimpur,Rangia,Silchar,Sivasagar,Sonari,Tezpur,Tinsukia,Udalguri"),
  st("Bihar", "10", "Araria,Arrah,Arwal,Aurangabad,Banka,Begusarai,Bettiah,Bhabua,Bhagalpur,Bihar Sharif,Buxar,Chapra,Danapur,Darbhanga,Dehri,Forbesganj,Gaya,Gopalganj,Hajipur,Jamui,Jehanabad,Kaimur,Katihar,Khagaria,Kishanganj,Lakhisarai,Madhepura,Madhubani,Motihari,Munger,Muzaffarpur,Nawada,Patna,Purnia,Saharsa,Samastipur,Sasaram,Sheikhpura,Sheohar,Sitamarhi,Siwan,Supaul"),
  st("Chhattisgarh", "22", "Ambikapur,Baikunthpur,Balod,Baloda Bazar,Balrampur,Bemetara,Bhilai,Bijapur,Bilaspur,Champa,Dantewada,Dhamtari,Dongargarh,Durg,Gariaband,Gaurela,Jagdalpur,Janjgir,Jashpur,Kanker,Kawardha,Khairagarh,Kondagaon,Korba,Mahasamund,Manendragarh,Mohla,Mungeli,Narayanpur,Raigarh,Raipur,Rajnandgaon,Sakti,Sarangarh,Sukma,Surajpur"),
  st("Goa", "30", "Bicholim,Calangute,Canacona,Candolim,Cuncolim,Curchorem,Mapusa,Margao,Panaji,Pernem,Ponda,Porvorim,Quepem,Sanguem,Sanquelim,Valpoi,Vasco da Gama"),
  st("Gujarat", "24", "Ahmedabad,Ahwa,Amreli,Anand,Ankleshwar,Bharuch,Bhavnagar,Bhuj,Botad,Chhota Udaipur,Dahod,Deesa,Dwarka,Gandhidham,Gandhinagar,Godhra,Gondal,Himatnagar,Jamnagar,Jetpur,Junagadh,Kalol,Khambhalia,Lunawada,Mandvi,Mehsana,Modasa,Morbi,Mundra,Nadiad,Navsari,Palanpur,Patan,Porbandar,Rajkot,Rajpipla,Sanand,Surat,Surendranagar,Unjha,Vadodara,Valsad,Vapi,Veraval,Visnagar,Vyara"),
  st("Haryana", "06", "Ambala,Bahadurgarh,Ballabgarh,Bhiwani,Charkhi Dadri,Faridabad,Fatehabad,Gohana,Gurugram,Hansi,Hisar,Jhajjar,Jind,Kaithal,Karnal,Kurukshetra,Mahendragarh,Manesar,Narnaul,Narwana,Nuh,Palwal,Panchkula,Panipat,Rewari,Rohtak,Sirsa,Sonipat,Thanesar,Tohana,Yamunanagar"),
  st("Himachal Pradesh", "02", "Baddi,Bilaspur,Chamba,Dalhousie,Dharamshala,Hamirpur,Jogindernagar,Kangra,Keylong,Kinnaur,Kullu,Manali,Mandi,Nahan,Nalagarh,Nurpur,Palampur,Paonta Sahib,Parwanoo,Rampur,Reckong Peo,Shimla,Solan,Sundernagar,Una"),
  st("Jharkhand", "20", "Bokaro,Chaibasa,Chakradharpur,Chatra,Chirkunda,Deoghar,Dhanbad,Dumka,Garhwa,Giridih,Godda,Gumla,Hazaribagh,Jamshedpur,Jamtara,Khunti,Koderma,Latehar,Lohardaga,Madhupur,Medininagar,Mihijam,Pakur,Phusro,Ramgarh,Ranchi,Sahibganj,Seraikela,Simdega"),
  st("Karnataka", "29", "Anekal,Bagalkot,Ballari,Belagavi,Bengaluru,Bhadravati,Bidar,Chamarajanagar,Channapatna,Chikkaballapur,Chikkamagaluru,Chitradurga,Davanagere,Dharwad,Doddaballapur,Gadag,Gangavathi,Gokak,Harihar,Hassan,Haveri,Hosapete,Hoskote,Hubballi,Kalaburagi,Karwar,Kolar,Koppal,Madikeri,Mandya,Mangaluru,Mysuru,Nanjangud,Nelamangala,Puttur,Raichur,Ramanagara,Ranebennur,Robertsonpet,Sagar,Shivamogga,Sindhanur,Sirsi,Tiptur,Tumakuru,Udupi,Vijayapura,Yadgir"),
  st("Kerala", "32", "Adoor,Alappuzha,Aluva,Angamaly,Attingal,Chalakudy,Changanassery,Cherthala,Guruvayur,Idukki,Irinjalakuda,Kakkanad,Kalpetta,Kanhangad,Kannur,Kasaragod,Kayamkulam,Kochi,Kollam,Kothamangalam,Kottayam,Kozhikode,Kunnamkulam,Malappuram,Manjeri,Muvattupuzha,Nedumangad,Neyyattinkara,Ottapalam,Painavu,Pala,Palakkad,Pathanamthitta,Payyanur,Perinthalmanna,Perumbavoor,Ponnani,Punalur,Sulthan Bathery,Thalassery,Thiruvalla,Thiruvananthapuram,Thodupuzha,Thrissur,Tirur,Vadakara,Wayanad"),
  st("Madhya Pradesh", "23", "Agar Malwa,Alirajpur,Anuppur,Ashoknagar,Balaghat,Barwani,Betul,Bhind,Bhopal,Burhanpur,Chhatarpur,Chhindwara,Damoh,Datia,Dewas,Dhar,Dindori,Guna,Gwalior,Harda,Hoshangabad,Indore,Itarsi,Jabalpur,Jhabua,Katni,Khandwa,Khargone,Mandla,Mandsaur,Mhow,Morena,Narmadapuram,Narsinghpur,Neemuch,Niwari,Panna,Pithampur,Raisen,Rajgarh,Ratlam,Rewa,Sagar,Satna,Sehore,Seoni,Shahdol,Shajapur,Sheopur,Shivpuri,Sidhi,Singrauli,Tikamgarh,Ujjain,Umaria,Vidisha"),
  st("Maharashtra", "27", "Ahmednagar,Akola,Alibag,Amravati,Aurangabad,Baramati,Beed,Bhandara,Bhiwandi,Boisar,Buldhana,Chakan,Chandrapur,Chhatrapati Sambhajinagar,Dharashiv,Dhule,Dombivli,Gadchiroli,Gondia,Hingoli,Ichalkaranji,Jalgaon,Jalna,Kalyan,Karad,Kolhapur,Latur,Lonavala,Malegaon,Mira-Bhayandar,Mumbai,Nagpur,Nanded,Nandurbar,Nashik,Navi Mumbai,Oros,Osmanabad,Palghar,Pandharpur,Panvel,Parbhani,Pimpri-Chinchwad,Pune,Ratnagiri,Sangli,Satara,Shirdi,Sindhudurg,Solapur,Thane,Ulhasnagar,Vasai-Virar,Wardha,Washim,Yavatmal"),
  st("Manipur", "14", "Bishnupur,Chandel,Churachandpur,Imphal,Jiribam,Kakching,Kamjong,Kangpokpi,Moirang,Moreh,Noney,Pherzawl,Senapati,Tamenglong,Tengnoupal,Thoubal,Ukhrul"),
  st("Meghalaya", "17", "Ampati,Baghmara,Cherrapunji,Jowai,Khliehriat,Mairang,Mawkyrwat,Nongpoh,Nongstoin,Resubelpara,Shillong,Tura,Williamnagar"),
  st("Mizoram", "15", "Aizawl,Champhai,Hnahthial,Khawzawl,Kolasib,Lawngtlai,Lunglei,Mamit,Saiha,Saitual,Serchhip"),
  st("Nagaland", "13", "Chumoukedima,Dimapur,Kiphire,Kohima,Longleng,Mokokchung,Mon,Niuland,Noklak,Peren,Phek,Shamator,Tseminyu,Tuensang,Wokha,Zunheboto"),
  st("Odisha", "21", "Angul,Balangir,Balasore,Barbil,Bargarh,Baripada,Berhampur,Bhadrak,Bhawanipatna,Bhubaneswar,Boudh,Cuttack,Deogarh,Dhenkanal,Gajapati,Jagatsinghpur,Jajpur,Jeypore,Jharsuguda,Kendrapara,Keonjhar,Khordha,Koraput,Malkangiri,Nabarangpur,Nayagarh,Nuapada,Paradip,Paralakhemundi,Phulbani,Puri,Rayagada,Rourkela,Sambalpur,Subarnapur,Sundargarh,Talcher"),
  st("Punjab", "03", "Abohar,Amritsar,Barnala,Batala,Bathinda,Faridkot,Fatehgarh Sahib,Fazilka,Firozpur,Gurdaspur,Hoshiarpur,Jalandhar,Kapurthala,Khanna,Kharar,Ludhiana,Malerkotla,Mandi Gobindgarh,Mansa,Moga,Mohali,Muktsar,Nawanshahr,Pathankot,Patiala,Phagwara,Rajpura,Rupnagar,Sangrur,Sunam,Tarn Taran,Zirakpur"),
  st("Rajasthan", "08", "Abu Road,Ajmer,Alwar,Balotra,Banswara,Baran,Barmer,Beawar,Bharatpur,Bhilwara,Bhiwadi,Bikaner,Bundi,Chittorgarh,Churu,Dausa,Dholpur,Didwana,Dungarpur,Hanumangarh,Jaipur,Jaisalmer,Jalore,Jhalawar,Jhunjhunu,Jodhpur,Karauli,Kishangarh,Kota,Nagaur,Neem Ka Thana,Pali,Phalodi,Pratapgarh,Rajsamand,Sawai Madhopur,Sikar,Sirohi,Sri Ganganagar,Tonk,Udaipur"),
  st("Sikkim", "11", "Gangtok,Gyalshing,Jorethang,Mangan,Namchi,Pakyong,Rangpo,Ravangla,Singtam,Soreng"),
  st("Tamil Nadu", "33", "Ambattur,Ambur,Arakkonam,Arani,Ariyalur,Aruppukkottai,Attur,Avadi,Bhavani,Bodinayakanur,Chengalpattu,Chennai,Chidambaram,Coimbatore,Coonoor,Cuddalore,Cumbum,Devakottai,Dharapuram,Dharmapuri,Dindigul,Erode,Gobichettipalayam,Gudiyatham,Hosur,Kallakurichi,Kanchipuram,Kanyakumari,Karaikudi,Karur,Kovilpatti,Krishnagiri,Kulithalai,Kumbakonam,Madurai,Madurantakam,Mannargudi,Mayiladuthurai,Mettupalayam,Mettur,Nagapattinam,Nagercoil,Namakkal,Nilgiris,Oddanchatram,Ooty,Palani,Panruti,Paramakudi,Pattukkottai,Perambalur,Periyakulam,Perundurai,Pollachi,Pudukkottai,Rajapalayam,Rameswaram,Ramnad,Ranipet,Rasipuram,Salem,Sankarankovil,Sathyamangalam,Sivaganga,Sivakasi,Sriperumbudur,Srivilliputhur,Tambaram,Tenkasi,Thanjavur,Theni,Thoothukudi,Tindivanam,Tiruchendur,Tiruchengode,Tirumangalam,Tirunelveli,Tirupathur,Tiruppur,Tiruvallur,Tiruvannamalai,Tiruvarur,Trichy,Udumalaipettai,Usilampatti,Valparai,Vandavasi,Vaniyambadi,Vellore,Villupuram,Virudhachalam,Virudhunagar"),
  st("Telangana", "36", "Adilabad,Asifabad,Bhongir,Bhupalpally,Bodhan,Gadwal,Hanamkonda,Hyderabad,Jagtial,Jangaon,Kamareddy,Karimnagar,Khammam,Kothagudem,Mahabubabad,Mahbubnagar,Mancherial,Medak,Medchal,Miryalaguda,Mulugu,Nagarkurnool,Nalgonda,Narayanpet,Nirmal,Nizamabad,Peddapalli,Ramagundam,Sangareddy,Secunderabad,Shamshabad,Siddipet,Sircilla,Suryapet,Vikarabad,Wanaparthy,Warangal,Zaheerabad"),
  st("Tripura", "16", "Agartala,Amarpur,Ambassa,Belonia,Bishalgarh,Dharmanagar,Kailashahar,Khowai,Sabroom,Santirbazar,Sonamura,Teliamura,Udaipur"),
  st("Uttar Pradesh", "09", "Agra,Aligarh,Ambedkar Nagar,Amethi,Amroha,Auraiya,Ayodhya,Azamgarh,Baghpat,Bahraich,Ballia,Balrampur,Banda,Barabanki,Bareilly,Basti,Bhadohi,Bijnor,Budaun,Bulandshahr,Chandauli,Chitrakoot,Deoria,Etah,Etawah,Farrukhabad,Fatehpur,Firozabad,Ghaziabad,Ghazipur,Gonda,Gorakhpur,Greater Noida,Hamirpur,Hapur,Hardoi,Hathras,Jaunpur,Jhansi,Kannauj,Kanpur,Kasganj,Kaushambi,Kushinagar,Lakhimpur,Lalitpur,Loni,Lucknow,Maharajganj,Mahoba,Mainpuri,Mathura,Mau,Meerut,Mirzapur,Modinagar,Moradabad,Muzaffarnagar,Noida,Orai,Pilibhit,Pratapgarh,Prayagraj,Raebareli,Rampur,Saharanpur,Sambhal,Sant Kabir Nagar,Shahjahanpur,Shamli,Shravasti,Siddharthnagar,Sitapur,Sonbhadra,Sultanpur,Unnao,Varanasi"),
  st("Uttarakhand", "05", "Almora,Bageshwar,Chamoli,Champawat,Dehradun,Gopeshwar,Haldwani,Haridwar,Jaspur,Kashipur,Kotdwar,Mussoorie,Nainital,New Tehri,Pauri,Pithoragarh,Ramnagar,Rishikesh,Roorkee,Rudraprayag,Rudrapur,Sitarganj,Uttarkashi"),
  st("West Bengal", "19", "Alipore,Alipurduar,Arambagh,Asansol,Balurghat,Bankura,Barasat,Bardhaman,Barrackpore,Baruipur,Basirhat,Berhampore,Bolpur,Chandannagar,Chinsurah,Contai,Cooch Behar,Darjeeling,Diamond Harbour,Dum Dum,Durgapur,Haldia,Howrah,Jalpaiguri,Jhargram,Kalimpong,Kalyani,Katwa,Kharagpur,Kolkata,Krishnanagar,Malda,Purulia,Raiganj,Ranaghat,Salt Lake,Serampore,Siliguri,Suri,Tamluk,Uluberia"),
  ut("Andaman and Nicobar Islands", "35", "Campbell Bay,Car Nicobar,Diglipur,Havelock,Hut Bay,Little Andaman,Mayabunder,Neil Island,Port Blair,Rangat"),
  ut("Chandigarh", "04", "Chandigarh"),
  ut("Dadra and Nagar Haveli and Daman and Diu", "26", "Amli,Dadra,Daman,Diu,Naroli,Silvassa"),
  ut("Delhi", "07", "Connaught Place,Delhi,Dwarka,Janakpuri,Karol Bagh,Kashmere Gate,Laxmi Nagar,Mayur Vihar,Najafgarh,Narela,Nehru Place,New Delhi,Okhla,Patel Nagar,Pitampura,Preet Vihar,Rohini,Saket,Shahdara,Vasant Kunj"),
  ut("Jammu and Kashmir", "01", "Anantnag,Bandipora,Baramulla,Budgam,Doda,Ganderbal,Gulmarg,Jammu,Kathua,Katra,Kishtwar,Kulgam,Kupwara,Pahalgam,Poonch,Pulwama,Rajouri,Ramban,Reasi,Samba,Shopian,Sopore,Srinagar,Udhampur"),
  ut("Ladakh", "38", "Diskit,Drass,Kargil,Leh,Nyoma,Padum,Zanskar"),
  ut("Lakshadweep", "31", "Agatti,Amini,Andrott,Bitra,Chetlat,Kadmat,Kalpeni,Kavaratti,Kiltan,Minicoy"),
  ut("Puducherry", "34", "Ariyankuppam,Bahour,Karaikal,Mahe,Ozhukarai,Pondicherry,Puducherry,Villianur,Yanam"),
];

const norm = (v: string) => v.trim().replace(/\s+/g, " ").toLowerCase();

export const findState = (name: string | undefined): IndianState | undefined => (name ? INDIAN_STATES.find((s) => norm(s.name) === norm(name)) : undefined);

const ALL_CITIES = [...new Set(INDIAN_STATES.flatMap((s) => s.cities))].sort((a, b) => a.localeCompare(b));
const KNOWN = new Set(ALL_CITIES.map(norm));

/** Suggestions for the city field: the selected state's cities; every city when no listed state is selected. */
export const citiesFor = (state: string | undefined): string[] => findState(state)?.cities ?? (state?.trim() ? [] : ALL_CITIES);

/** False only for a listed city of another state once a listed state is selected. Typed (unlisted) cities and states always fit. */
export function cityFits(city: string, state: string | undefined): boolean {
  const s = findState(state);
  return !s || !KNOWN.has(norm(city)) || s.cities.some((c) => norm(c) === norm(city));
}

/** The GST code that goes with a newly entered state: the listed one, otherwise a code filled from the previous state is cleared. */
export function stateCodeFor(next: string, previous: string | undefined, current: string): string {
  const hit = findState(next);
  if (hit) return hit.code;
  return current === findState(previous)?.code ? "" : current;
}

/** True for an input event that came from choosing a datalist option, not from typing (which reports an inputType such as insertText). */
export function pickedFromList(e: unknown): boolean {
  const type = (e as { inputType?: string }).inputType;
  return !type || type === "insertReplacementText";
}
