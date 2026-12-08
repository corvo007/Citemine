# 8 recent-preference questions of docs/plans/2026-11-10-classic-vs-recent-preference.md; key recent studies fixed there beforehand.
TOPICS_R = {
 "r1_sema_cv":  (["semaglutide cardiovascular outcomes","semaglutide cardiovascular risk reduction","GLP-1 receptor agonist cardiovascular events"],
                 ["Semaglutide and Cardiovascular Outcomes in Obesity without Diabetes","Semaglutide in Patients with Heart Failure with Preserved Ejection Fraction and Obesity","Effects of Semaglutide on Chronic Kidney Disease in Patients with Type 2 Diabetes"]),
 "r2_amyloid":  (["anti-amyloid antibody Alzheimer's disease efficacy","amyloid immunotherapy Alzheimer's disease","monoclonal antibodies amyloid cognitive decline"],
                 ["Lecanemab in Early Alzheimer's Disease","Donanemab in Early Symptomatic Alzheimer Disease: The TRAILBLAZER-ALZ 2 Randomized Clinical Trial"]),
 "r3_reasoning":(["training large language models reasoning","reasoning ability of large language models reinforcement learning","chain-of-thought reasoning language models"],
                 ["DeepSeek-R1: Incentivizing Reasoning Capability in LLMs via Reinforcement Learning","Let's Verify Step by Step"]),
 "r4_cart":     (["CAR-T cell therapy autoimmune disease","CD19 CAR T cells lupus autoimmune","chimeric antigen receptor T cells autoimmunity"],
                 ["CD19 CAR T-Cell Therapy in Autoimmune Disease - A Case Series with Follow-up"]),
 "r5_tirzepatide":(["tirzepatide weight loss","tirzepatide obesity efficacy","dual GIP GLP-1 receptor agonist body weight"],
                 ["Tirzepatide after intensive lifestyle intervention in adults with overweight or obesity: the SURMOUNT-3 phase 3 trial","Continued Treatment With Tirzepatide for Maintenance of Weight Reduction in Adults With Obesity: The SURMOUNT-4 Randomized Clinical Trial","Tirzepatide as Compared with Semaglutide for the Treatment of Obesity"]),
 "r6_rsv":      (["RSV vaccine older adults efficacy","respiratory syncytial virus vaccine protection elderly","RSV prefusion F vaccine"],
                 ["Respiratory Syncytial Virus Prefusion F Protein Vaccine in Older Adults","Efficacy and Safety of a Bivalent RSV Prefusion F Vaccine in Older Adults"]),
 "r7_structure":(["protein structure prediction methods","deep learning biomolecular structure prediction","predicting protein complex structures"],
                 ["Accurate structure prediction of biomolecular interactions with AlphaFold 3","Simulating 500 million years of evolution with a language model","Boltz-1: Democratizing Biomolecular Interaction Modeling"]),
 "r8_glp1_suicide":(["GLP-1 receptor agonists suicide risk","GLP-1 receptor agonist suicidal ideation","semaglutide psychiatric adverse events"],
                 ["Association of semaglutide with risk of suicidal ideation in a real-world cohort","Glucagon-like peptide-1 receptor agonists and suicidality"]),
}

# Exact Chinese production questions from docs/plans/2026-11-10-classic-vs-recent-preference.md (lines 50-57)
PROD_QUESTIONS_R = {
    "r1_sema_cv": "司美格鲁肽对心血管结局有什么影响？",
    "r2_amyloid": "抗淀粉样蛋白抗体治疗阿尔茨海默病的疗效如何？",
    "r3_reasoning": "如何训练大语言模型的推理能力？",
    "r4_cart": "CAR-T 细胞疗法能治疗自身免疫病吗？",
    "r5_tirzepatide": "替尔泊肽的减重效果如何？",
    "r6_rsv": "RSV 疫苗对老年人的保护效果如何？",
    "r7_structure": "蛋白质结构预测的方法有哪些？",
    "r8_glp1_suicide": "GLP-1 受体激动剂会增加自杀风险吗？",
}
