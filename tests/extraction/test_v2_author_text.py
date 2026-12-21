"""Comprehensive unit tests for eng_universe.extraction.v2.author_text."""

from __future__ import annotations

import pytest

from eng_universe.extraction.v2.author_text import (
    CleanedAuthorSpan,
    clean_author_span,
    is_org_like_name,
    normalize_author_key,
    parse_author_names,
)


# ---------------------------------------------------------------------------
# 1. All 8 multi-author separator patterns + DOM segment boundaries
# ---------------------------------------------------------------------------


class TestMultiAuthorSeparators:
    def test_comma_only(self) -> None:
        res = clean_author_span(
            "By Rittik Banik, Yunhao Cao, Steven De Gryze, Sean O'Byrne"
        )
        assert res.names == [
            "Rittik Banik",
            "Yunhao Cao",
            "Steven De Gryze",
            "Sean O'Byrne",
        ]
        assert res.had_by_prefix is True

    def test_comma_and_with_missing_spaces_after_commas(self) -> None:
        names = parse_author_names(
            "Juan Miguel Cejuela,Zhiyuan Zheng, and Denzil Correa"
        )
        assert names == ["Juan Miguel Cejuela", "Zhiyuan Zheng", "Denzil Correa"]

    def test_comma_and_without_oxford_comma(self) -> None:
        names = parse_author_names(
            "By Farshad Ghodsian, Jesse Clayton and Varun Nanda Kumar"
        )
        assert names == ["Farshad Ghodsian", "Jesse Clayton", "Varun Nanda Kumar"]

    def test_and_only(self) -> None:
        assert parse_author_names("Michael Leslie and Abe Carryl") == [
            "Michael Leslie",
            "Abe Carryl",
        ]

    def test_ampersand_only(self) -> None:
        assert parse_author_names("Alexi Robbins & Fredrika Lindh") == [
            "Alexi Robbins",
            "Fredrika Lindh",
        ]

    def test_comma_and_ampersand(self) -> None:
        res = clean_author_span(
            "Posted by Alex Evenson , Aleco Kastanos & Jeroen Nieboer on Friday, February 27, 2026"
        )
        assert res.names == ["Alex Evenson", "Aleco Kastanos", "Jeroen Nieboer"]
        assert res.had_by_prefix is True
        assert res.had_embedded_date is True

    def test_slash_separator(self) -> None:
        res = clean_author_span(
            "by Max Da Silva\n\n/ Jason Kim\n\n/ Quique Fagoaga\n\nPublished on Sep 10, 2026"
        )
        assert res.names == ["Max Da Silva", "Jason Kim", "Quique Fagoaga"]
        assert res.had_by_prefix is True
        assert res.had_embedded_date is True

    def test_slash_with_mononym_author(self) -> None:
        assert parse_author_names("by Burke Libbey / Javier Moreno / River") == [
            "Burke Libbey",
            "Javier Moreno",
            "River",
        ]

    def test_bullet_separator_with_leading_date(self) -> None:
        res = clean_author_span("Aug 1, 2018 • Jesse Brizzi • Lou Kratz")
        assert res.names == ["Jesse Brizzi", "Lou Kratz"]
        assert res.had_embedded_date is True

    def test_semicolon_and_newline_separators(self) -> None:
        assert parse_author_names("By: John Doe; Jane Smith") == [
            "John Doe",
            "Jane Smith",
        ]
        assert parse_author_names("Tisho Mateev\n\nMirko Ortensi") == [
            "Tisho Mateev",
            "Mirko Ortensi",
        ]

    def test_wide_whitespace_separator(self) -> None:
        assert parse_author_names("Karina Devadoss   Brian LaMattina") == [
            "Karina Devadoss",
            "Brian LaMattina",
        ]

    def test_dom_segments_split_unpunctuated_cards(self) -> None:
        names = parse_author_names(
            "Richard MarmorsteinAustin Ray",
            segments=["Richard Marmorstein", "Austin Ray"],
        )
        assert names == ["Richard Marmorstein", "Austin Ray"]

    def test_dom_segments_reassemble_inline_punctuation(self) -> None:
        res = clean_author_span(
            "By : Jose Santos , Mike Barry",
            segments=["By", ":", "Jose Santos", ",", "Mike Barry"],
        )
        assert res.names == ["Jose Santos", "Mike Barry"]
        assert res.had_by_prefix is True


# ---------------------------------------------------------------------------
# 2. All prefix forms & missing-space concatenations
# ---------------------------------------------------------------------------


class TestPrefixesAndMissingSpace:
    @pytest.mark.parametrize(
        ("raw", "expected"),
        [
            ("By Jonathan Bentz", ["Jonathan Bentz"]),
            ("by Leigh Dyer", ["Leigh Dyer"]),
            ("BY Jacob Lube", ["Jacob Lube"]),
            ("By: Wren Dougherty", ["Wren Dougherty"]),
            ("By : Harrison Katz", ["Harrison Katz"]),
            ("Author: Eric Provencher", ["Eric Provencher"]),
            ("Authors: Nilesh Mishra and Ajit Koti", ["Nilesh Mishra", "Ajit Koti"]),
            ("Written by Max McGuinness", ["Max McGuinness"]),
            ("Authored by Onur Karaman", ["Onur Karaman"]),
            ("Authored byOnur Karaman", ["Onur Karaman"]),
            ("Written byAlice Smith", ["Alice Smith"]),
            ("ByJohn Doe", ["John Doe"]),
            ("Authors:Jane Doe, Bob Lee", ["Jane Doe", "Bob Lee"]),
            ("// By Ilya Yakovlev • Aug 18, 2026", ["Ilya Yakovlev"]),
            ("— Daniel Abib", ["Daniel Abib"]),
            ("Posted by Alex Evenson", ["Alex Evenson"]),
            ("Published by Dimitri Mazmanov, Principal Product Manager", ["Dimitri Mazmanov"]),
            ("Presented by Audrey-Anne Guindon, Jonathan Ohayon", ["Audrey-Anne Guindon", "Jonathan Ohayon"]),
            ("Blog post written by Kshetrajna Raghavan and Ricardo Tejedor", ["Kshetrajna Raghavan", "Ricardo Tejedor"]),
            ("This article was written by Adam Jones and Conor Kelly.", ["Adam Jones", "Conor Kelly"]),
            ("Article written by David Dworken and Oliver Weller-Davies", ["David Dworken", "Oliver Weller-Davies"]),
            ("le 22/09/2026 par Marina Wiesel", ["Marina Wiesel"]),
            ("April 22, 2026\n by Justina Bartulevičienė and Benediktas Kazanavičius", ["Justina Bartulevičienė", "Benediktas Kazanavičius"]),
        ],
    )
    def test_by_prefixes(self, raw: str, expected: list[str]) -> None:
        res = clean_author_span(raw)
        assert res.names == expected
        assert res.had_by_prefix is True

    def test_french_date_and_prefix_flags(self) -> None:
        res = clean_author_span("le 22/09/2026 par Emmanuel Lin Toulemonde")
        assert res.names == ["Emmanuel Lin Toulemonde"]
        assert res.had_by_prefix is True
        assert res.had_embedded_date is True

    def test_missing_space_name_concatenations_without_segments(self) -> None:
        assert parse_author_names("Richard MarmorsteinAustin Ray") == [
            "Richard Marmorstein",
            "Austin Ray",
        ]
        assert parse_author_names(
            "Blake WilliamsMueed RehmanVishal SundaramBrad Hoeweler"
        ) == [
            "Blake Williams",
            "Mueed Rehman",
            "Vishal Sundaram",
            "Brad Hoeweler",
        ]
        assert parse_author_names("CJ EnrightWill KohFelix Zhang") == [
            "CJ Enright",
            "Will Koh",
            "Felix Zhang",
        ]
        assert parse_author_names("Joe ChinGreg Crist") == ["Joe Chin", "Greg Crist"]

    def test_missing_space_name_role_concatenations_without_segments(self) -> None:
        res1 = clean_author_span("Luke Phillips-SheardEngineering Manager, Infrastructure")
        assert res1.names == ["Luke Phillips-Sheard"]
        assert res1.had_role_suffix is True

        res2 = clean_author_span(
            "Swati ManochaOffice of the CISO Regional Lead (APAC)\n\n"
            "Bethany CarterSenior Manager - Trust and Assurance"
        )
        assert res2.names == ["Swati Manocha", "Bethany Carter"]
        assert res2.had_role_suffix is True

        res3 = clean_author_span("Jonathan HefnerMember of Technical Staff")
        assert res3.names == ["Jonathan Hefner"]
        assert res3.had_role_suffix is True

    def test_preserves_legitimate_camelcase_names(self) -> None:
        # Surnames with CamelCase prefixes and East-Asian CamelCase given names
        assert parse_author_names("By Yann LeCun, Jerome Pesenti") == [
            "Yann LeCun",
            "Jerome Pesenti",
        ]
        assert parse_author_names("Nathan VanBenschoten (Chief Architect)") == [
            "Nathan VanBenschoten"
        ]
        assert parse_author_names("By Khalil BenKhaled, Aditya Sahu") == [
            "Khalil BenKhaled",
            "Aditya Sahu",
        ]
        assert parse_author_names("ZhongLi Shen") == ["ZhongLi Shen"]
        assert parse_author_names("Jason Liu, LinKai Ma, Yuxuan Wang") == [
            "Jason Liu",
            "LinKai Ma",
            "Yuxuan Wang",
        ]
        assert parse_author_names("Peyton McCullough") == ["Peyton McCullough"]
        assert parse_author_names("Greg MacWilliam") == ["Greg MacWilliam"]


# ---------------------------------------------------------------------------
# 3. Roles, job titles, affiliations, credentials, and nicknames
# ---------------------------------------------------------------------------


class TestRolesAffiliationsAndNicknames:
    def test_inline_and_newline_role_suffixes(self) -> None:
        assert clean_author_span("Bryan Cantrill\nCTO") == CleanedAuthorSpan(
            names=["Bryan Cantrill"], had_role_suffix=True
        )
        assert clean_author_span("Faris Mohammad Member of Technical Staff").names == [
            "Faris Mohammad"
        ]
        assert clean_author_span("iliana etaoin\nSystems Engineer").names == [
            "iliana etaoin"
        ]
        assert clean_author_span("Jarrod Ballou - Head of Brand Creative").names == [
            "Jarrod Ballou"
        ]
        assert clean_author_span("Ismail Ajagbe\n\nTechnical Author").names == [
            "Ismail Ajagbe"
        ]

    def test_company_at_sign_is_role_not_handle(self) -> None:
        res = clean_author_span(
            "James Huang\n\nMember of Technical Staff @ Brain Co"
        )
        assert res.names == ["James Huang"]
        assert res.had_role_suffix is True
        assert res.had_handle is False

        res_flat = clean_author_span(
            "Matt Shu Member of Technical Staff @ Brain Co "
            "Joel Jensen BizOps @ Brain Co. Former VP @ Citadel, Bain"
        )
        assert res_flat.names == ["Matt Shu", "Joel Jensen"]
        assert res_flat.had_role_suffix is True
        assert res_flat.had_handle is False

    def test_parenthetical_roles_vs_middle_nicknames(self) -> None:
        # Trailing parentheticals stripped
        res = clean_author_span(
            "Edward Yu (Applied Compute), Jacob Phillips (Applied Compute)\n\nguest"
        )
        assert res.names == ["Edward Yu", "Jacob Phillips"]
        assert res.had_role_suffix is True

        res2 = clean_author_span(
            "Author: Colton Padden (Software Engineer), Dagster Labs"
        )
        assert res2.names == ["Colton Padden"]
        assert res2.had_by_prefix is True
        assert res2.had_role_suffix is True

        # Spotify multi-author parenthetical roles containing commas & slashes
        res3 = clean_author_span(
            "Published by Sebastian Ankargren (Senior Data Scientist), "
            "Joel Persson (Research Scientist, Computational Economics), and "
            "Mårten Schultzberg (Senior Manager/Staff Data Scientist)"
        )
        assert res3.names == [
            "Sebastian Ankargren",
            "Joel Persson",
            "Mårten Schultzberg",
        ]
        assert res3.had_by_prefix is True
        assert res3.had_role_suffix is True

        # Middle nicknames MUST be preserved!
        res4 = clean_author_span(
            "By Jackie (Jiaqi) Xu, Dev (Devashish) Shankar, Xiaoyi (Leo) Liu"
        )
        assert res4.names == [
            "Jackie (Jiaqi) Xu",
            "Dev (Devashish) Shankar",
            "Xiaoyi (Leo) Liu",
        ]
        assert res4.had_role_suffix is False

        res5 = clean_author_span("Authors: Vaibhav (VB) Srivastav, Katia Gil Guzman")
        assert res5.names == ["Vaibhav (VB) Srivastav", "Katia Gil Guzman"]

    def test_comma_roles_and_alternating_company_affiliations(self) -> None:
        res1 = clean_author_span("Author: Yarden Katz, Product Manager, Figma")
        assert res1.names == ["Yarden Katz"]
        assert res1.had_role_suffix is True

        res2 = clean_author_span("Diogo Almeida, founder, TypeSafe")
        assert res2.names == ["Diogo Almeida"]
        assert res2.had_role_suffix is True

        res3 = clean_author_span(
            "Published by Tyson Singer, Head of Technology and Platforms, SVP"
        )
        assert res3.names == ["Tyson Singer"]
        assert res3.had_role_suffix is True

        res4 = clean_author_span(
            "Published by Mattias Frånberg, Senior Data Scientist and "
            "Mårten Schultzberg, Senior Manager, Staff Data Scientist"
        )
        assert res4.names == ["Mattias Frånberg", "Mårten Schultzberg"]

        res5 = clean_author_span(
            "By Conner Swenberg, Coinbase, Amie Corso, Coinbase, and Simon Lacoursière, Shopify"
        )
        assert res5.names == [
            "Conner Swenberg",
            "Amie Corso",
            "Simon Lacoursière",
        ]
        assert res5.had_role_suffix is True

        res6 = clean_author_span(
            "By Akshay Sarma, Principal Engineer, Verizon Media & "
            "Brian Xiao, Software Engineer, Verizon Media"
        )
        assert res6.names == ["Akshay Sarma", "Brian Xiao"]

    def test_google_multi_card_with_phd_and_company_sublines(self) -> None:
        res = clean_author_span(
            "Yufeng Guo Developer Advocate Core ML Frameworks\n\n"
            "Jonas Glombitza, PhD Erlangen Centre for Astroparticle Physics",
            segments=[
                "Yufeng Guo",
                "Developer Advocate",
                "Core ML Frameworks",
                "Jonas Glombitza, PhD",
                "Erlangen Centre for Astroparticle Physics",
            ],
        )
        assert res.names == ["Yufeng Guo", "Jonas Glombitza"]
        assert res.had_role_suffix is True

        res2 = clean_author_span(
            "Lu Wang Software Engineer\n\nNaushir Patuck Software Engineer Raspberry Pi Ltd\n\n"
            "José María Casanova Graphics Software Engineer Igalia",
            segments=[
                "Lu Wang",
                "Software Engineer",
                "Naushir Patuck",
                "Software Engineer",
                "Raspberry Pi Ltd",
                "José María Casanova",
                "Graphics Software Engineer",
                "Igalia",
            ],
        )
        assert res2.names == ["Lu Wang", "Naushir Patuck", "José María Casanova"]

    def test_stripe_uncommad_role_with_team_commas(self) -> None:
        res = clean_author_span(
            "Bart Heideman Head of Product, Payouts, FX & Marketplaces"
        )
        assert res.names == ["Bart Heideman"]
        assert res.had_role_suffix is True

        res2 = clean_author_span(
            "Kai Strubel Product Manager, Smart Disputes\n\n"
            "Nithin Chandy Software Engineer, Smart Disputes"
        )
        assert res2.names == ["Kai Strubel", "Nithin Chandy"]

    def test_uber_overflow_count_and_blender_category(self) -> None:
        res = clean_author_span(
            "Deepanshu Mehndiratta\n\nSenior Staff Engineer\n\n"
            "Alok Srivastava\n\nPrincipal Engineer\n\n"
            "Vibhor Dhingra\n\nSr Software Engineer\n\n1+"
        )
        assert res.names == [
            "Deepanshu Mehndiratta",
            "Alok Srivastava",
            "Vibhor Dhingra",
        ]
        assert parse_author_names("Hedi Zandi, Ben Sabic, and 1 other") == [
            "Hedi Zandi",
            "Ben Sabic",
        ]
        res_blender = clean_author_span(
            "July 30th, 2026\n\nGeneral Development\n\nJacques Lucke"
        )
        assert res_blender.names == ["Jacques Lucke"]
        assert res_blender.had_embedded_date is True
        assert res_blender.had_role_suffix is True


# ---------------------------------------------------------------------------
# 4. Dates, reading times, handles, sr-only labels, social/markdown links
# ---------------------------------------------------------------------------


class TestDatesReadingTimesHandlesAndLinks:
    def test_embedded_dates_and_reading_times(self) -> None:
        res = clean_author_span(
            "Theo Julienne·@theojulienne\n\nNovember 21, 2019 | Updated March 22, 2020\n\n| 23 minutes"
        )
        assert res.names == ["Theo Julienne"]
        assert res.had_handle is True
        assert res.had_embedded_date is True
        assert res.had_reading_time is True

        res2 = clean_author_span("Wilson Lin17 min read")
        assert res2.names == ["Wilson Lin"]
        assert res2.had_reading_time is True

        res3 = clean_author_span(
            "Updated: January 14, 2026•Adrien Grand (Engineer), Morgan Gallant (Engineer)"
        )
        assert res3.names == ["Adrien Grand", "Morgan Gallant"]
        assert res3.had_embedded_date is True
        assert res3.had_role_suffix is True

        res4 = clean_author_span(
            "by Micah Walter on 24 SEP 2026 in Amazon EventBridge, Application Integration, Launch Permalink Comments Share"
        )
        assert res4.names == ["Micah Walter"]
        assert res4.had_by_prefix is True
        assert res4.had_embedded_date is True

        res5 = clean_author_span("LONDON, 22 September 2026 — Jane Doe")
        assert res5.names == ["Jane Doe"]
        assert res5.had_embedded_date is True

    def test_handles_bracketed_duplicated_bluesky_and_huggingface(self) -> None:
        res1 = clean_author_span("Nick Van Wiggeren [ @ NickVanWig ] | September 10, 2026")
        assert res1.names == ["Nick Van Wiggeren"]
        assert res1.had_handle is True
        assert res1.had_embedded_date is True

        res2 = clean_author_span(
            "Author Name Thomas Ptacek @tqbf @tqbf Author Name Peter Cai @PeterCxy @PeterCxy"
        )
        assert res2.names == ["Thomas Ptacek", "Peter Cai"]
        assert res2.had_handle is True

        res3 = clean_author_span(
            "Name Ben Johnson @benbjohnson @benbjohnson"
        )
        assert res3.names == ["Ben Johnson"]
        assert res3.had_handle is True

        res4 = clean_author_span(
            "Name Sam Ruby bsky:intertwingly.net bsky:intertwingly.net"
        )
        assert res4.names == ["Sam Ruby"]
        assert res4.had_handle is True

        res5 = clean_author_span(
            "",
            segments=[
                "xx",
                "tugot17",
                "LiquidAI",
                "Yuri Khrustalev",
                "ykhrustalev",
                "LiquidAI",
                "Leonie Monigatti",
                "iamleonie",
                "LiquidAI",
                "Viviana Márquez",
                "vivianamarquez",
                "LiquidAI",
            ],
        )
        assert res5.names == [
            "tugot17",
            "Yuri Khrustalev",
            "Leonie Monigatti",
            "Viviana Márquez",
        ]
        assert res5.had_handle is True
        assert res5.had_role_suffix is True

        # Ensure display name + matching lowercase handle ("Lysandre" / "lysandre") is NOT dropped
        res6 = clean_author_span(
            "",
            segments=[
                "Marc Sun",
                "marcsun13",
                "Arthur Zucker",
                "ArthurZ",
                "Lysandre",
                "lysandre",
            ],
        )
        assert res6.names == ["Marc Sun", "Arthur Zucker", "Lysandre"]
        assert res6.had_handle is True

    def test_markdown_link_social_links_double_apostrophe_and_quotes(self) -> None:
        res1 = clean_author_span(
            "Posted by [Raunak choudhary] (https://www.linkedin.com/in/raunak-chowdhary-b49406b1)"
        )
        assert res1.names == ["Raunak choudhary"]
        assert res1.had_by_prefix is True

        assert parse_author_names("Frederick O''Brien") == ["Frederick O'Brien"]
        assert parse_author_names("BY “Katie Nelson”") == ["Katie Nelson"]
        assert parse_author_names("BY Lydell Newby III") == ["Lydell Newby III"]

        res2 = clean_author_span(
            "This blog was co-authored by:\n\n"
            "Hammad Khalid, Senior Staff Developer (LinkedIn, X),\n\n"
            "Hanying (Elsa) Huang, Staff Developer (LinkedIn), and\n\n"
            "Brendan Dougherty, Staff Production Engineer (LinkedIn)."
        )
        assert res2.names == [
            "Hammad Khalid",
            "Hanying (Elsa) Huang",
            "Brendan Dougherty",
        ]
        assert res2.had_by_prefix is True
        assert res2.had_role_suffix is True
        assert res2.had_secondary_credit is False


# ---------------------------------------------------------------------------
# 5. Secondary credits (Thanks / Reviewed by / Tech Editor / Leadership / etc.)
# ---------------------------------------------------------------------------


class TestSecondaryCredits:
    def test_thanks_and_contributions_clauses_stripped(self) -> None:
        res1 = clean_author_span(
            "Written by John Hughes. Special thanks to Alex Isken, Alexander Glynn, "
            "and Soyary Sunthorn for their contributions."
        )
        assert res1.names == ["John Hughes"]
        assert res1.had_by_prefix is True
        assert res1.had_secondary_credit is True

        res2 = clean_author_span(
            "Written by Sam McAllister, with thanks to Stuart Ritchie, Jonathan Gray, and many others."
        )
        assert res2.names == ["Sam McAllister"]
        assert res2.had_secondary_credit is True

        res3 = clean_author_span(
            "Written by Bin Wu, with contributions from Adam Jones, Artur Renault, "
            "and the Claude Developer Platform team."
        )
        assert res3.names == ["Bin Wu"]
        assert res3.had_secondary_credit is True

        res4 = clean_author_span(
            "Written by Ken Aizawa with valuable contributions from colleagues across "
            "Research (Barry Zhang, Zachary Witten), MCP (Theodora Chu)."
        )
        assert res4.names == ["Ken Aizawa"]
        assert res4.had_secondary_credit is True

        res5 = clean_author_span(
            "Written by Mikaela Grace, Jeremy Hadfield, Rodrigo Olivares, and Jiri De Jonghe. "
            "We're also grateful to David Hershey and others for their contributions."
        )
        assert res5.names == [
            "Mikaela Grace",
            "Jeremy Hadfield",
            "Rodrigo Olivares",
            "Jiri De Jonghe",
        ]
        assert res5.had_secondary_credit is True

        res6 = clean_author_span(
            "Written by Anthropic's Applied AI team: Prithvi Rajasekaran, Ethan Dixon, "
            "Carly Ryan, and Jeremy Hadfield, with contributions from team members Rafi Ayub."
        )
        assert res6.names == [
            "Prithvi Rajasekaran",
            "Ethan Dixon",
            "Carly Ryan",
            "Jeremy Hadfield",
        ]
        assert res6.had_by_prefix is True
        assert res6.had_secondary_credit is True

    def test_reviewed_by_tech_editor_leadership_and_collaboration(self) -> None:
        res1 = clean_author_span(
            "Written by\n\nJesse Sumrak\n\nTwilion\n\nReviewed by\n\nLyssa Test\n\nTwilion"
        )
        assert res1.names == ["Jesse Sumrak"]
        assert res1.had_by_prefix is True
        assert res1.had_role_suffix is True
        assert res1.had_secondary_credit is True

        res2 = clean_author_span(
            "Written by Massimiliano Squire — Reviewed by Sam Rigg"
        )
        assert res2.names == ["Massimiliano Squire"]
        assert res2.had_secondary_credit is True

        res3 = clean_author_span(
            "Anton Lovchikov\n\nHead of Design\n\n"
            "Yuri Mandrikov\n\nFrontend Engineer\n\n"
            "Travis Turner\n\nTech Editor"
        )
        assert res3.names == ["Anton Lovchikov", "Yuri Mandrikov"]
        assert res3.had_role_suffix is True
        assert res3.had_secondary_credit is True

        res4 = clean_author_span(
            "Authors : Marsan Ma, Nikhil Lopes, Raj Amrit\nLeadership: Iris Wang, Madhu Kurup"
        )
        assert res4.names == ["Marsan Ma", "Nikhil Lopes", "Raj Amrit"]
        assert res4.had_by_prefix is True
        assert res4.had_secondary_credit is True

        res5 = clean_author_span(
            "Kevin Lu in collaboration with others at Thinking Machines"
        )
        assert res5.names == ["Kevin Lu"]
        assert res5.had_secondary_credit is True

        res6 = clean_author_span("Written by Jane Doe. Co-authored by John Smith.")
        assert res6.names == ["Jane Doe"]
        assert res6.had_secondary_credit is True


# ---------------------------------------------------------------------------
# 6. Avatar initials vs genuine 2-letter first names / initials
# ---------------------------------------------------------------------------


class TestAvatarInitials:
    def test_strips_avatar_initials(self) -> None:
        res1 = clean_author_span("LA\n\nLaura Abbott\nEngineer")
        assert res1.names == ["Laura Abbott"]
        assert res1.had_role_suffix is True

        assert parse_author_names("LA Laura Abbott Engineer") == ["Laura Abbott"]
        assert parse_author_names("TC by Ted Chaiwachirasak") == ["Ted Chaiwachirasak"]
        assert parse_author_names("MDS by Max Da Silva") == ["Max Da Silva"]
        assert parse_author_names("xx tugot17") == ["tugot17"]

    def test_preserves_genuine_short_first_names_and_initials(self) -> None:
        assert parse_author_names("AJ Gerstenhaber and Kenny Johnson") == [
            "AJ Gerstenhaber",
            "Kenny Johnson",
        ]
        assert parse_author_names("J. K. Rowling") == ["J. K. Rowling"]
        assert parse_author_names("TJ Holowaychuk") == ["TJ Holowaychuk"]
        assert parse_author_names("GP Musumeci") == ["GP Musumeci"]
        assert parse_author_names("J Simpson") == ["J Simpson"]
        assert parse_author_names("Raghavendra K M") == ["Raghavendra K M"]
        assert parse_author_names("Simon L. & Tomas R.") == ["Simon L.", "Tomas R."]
        assert parse_author_names(
            "Written by Erik S. and Barry Zhang. This work draws upon our experiences."
        ) == ["Erik S.", "Barry Zhang"]


# ---------------------------------------------------------------------------
# 7. Bio truncation & leaked related-article titles
# ---------------------------------------------------------------------------


class TestBioTruncation:
    def test_single_and_multi_bio_boxes(self) -> None:
        res1 = clean_author_span(
            "Cristian Rivera Cristian is a Staff Engineer on Stripe's Web Presence "
            "and Platform team. He created Harbor."
        )
        assert res1.names == ["Cristian Rivera"]
        assert res1.had_role_suffix is True

        res2 = clean_author_span(
            "About the author s\n\n/About the author s\n\n"
            "Jack Loughran\n\nJack Loughran is a Software Engineer on the Service Mesh team.\n\n"
            "Cara Mecozzi\n\nCara Mecozzi is a technical writer at Stripe working across the engineering organization.\n\n"
            "Modern Java at Stripe: Language upgrades as a service"
        )
        assert res2.names == ["Jack Loughran", "Cara Mecozzi"]
        assert res2.had_role_suffix is True

        res3 = clean_author_span(
            "About the author s / About the author s "
            "Fable Tales Fable works on Developer Productivity at Stripe. "
            "Anna Mason Anna Mason is a technical writer at Stripe working across the engineering organization. "
            "Meet Stripe's Knowledge AI Platform "
            "How API changes flow into Stripe's developer products"
        )
        assert res3.names == ["Fable Tales", "Anna Mason"]

    def test_multi_paragraph_contributors_bio_list(self) -> None:
        res = clean_author_span(
            "Contributors\n\n"
            "Eric Poirier is a Technical Lead for Shopify’s HR Technology Team. "
            "He is product manager for the Rewards Wallet.\n\n"
            "Omas Abdullah is a Development Manager at Shopify.\n\n"
            "Heitor Gama is a Data Scientist at Shopify."
        )
        assert res.names == ["Eric Poirier", "Omas Abdullah", "Heitor Gama"]
        assert res.had_by_prefix is True
        assert res.had_role_suffix is True

    def test_anthropic_appositive_role_and_relative_clause(self) -> None:
        res1 = clean_author_span(
            "Written by Prithvi Rajasekaran, a member of our Labs team."
        )
        assert res1.names == ["Prithvi Rajasekaran"]
        assert res1.had_by_prefix is True
        assert res1.had_role_suffix is True

        res2 = clean_author_span(
            "Written by Barry Zhang, Keith Lazuka, and Mahesh Murag, who all really like folders. "
            "Special thanks to the many others across Anthropic."
        )
        assert res2.names == ["Barry Zhang", "Keith Lazuka", "Mahesh Murag"]
        assert res2.had_secondary_credit is True


# ---------------------------------------------------------------------------
# 8. Org / team detection (kept, not discarded, flagged is_org_like=True)
# ---------------------------------------------------------------------------


class TestOrgAndTeamBylines:
    @pytest.mark.parametrize(
        ("raw", "expected_name"),
        [
            ("Shopify Engineering", "Shopify Engineering"),
            ("by Shopify Engineering\n\nPublished on Jan 11, 2012", "Shopify Engineering"),
            ("GitHub Engineering", "GitHub Engineering"),
            ("// By Dropbox Team • Sep 23, 2026", "Dropbox Team"),
            ("eBay News Team", "eBay News Team"),
            ("Author: Cursor Team", "Cursor Team"),
            ("Google AI Edge Team", "Google AI Edge Team"),
            ("Author: OpenAI Rosalind team", "OpenAI Rosalind team"),
            ("The ClickStack Team", "The ClickStack Team"),
            ("Thinking Machines", "Thinking Machines"),
            ("Discord Engineering", "Discord Engineering"),
            ("[GitLab]", "GitLab"),
            ("ClickHouse", "ClickHouse"),
            ("Postmark team", "Postmark team"),
            ("Elastic DevRel team", "Elastic DevRel team"),
            ("Streamhouse Working Group", "Streamhouse Working Group"),
            ("by The Databricks AI Product and Engineering Team", "The Databricks AI Product and Engineering Team"),
            ("GeForce NOW Community", "GeForce NOW Community"),
            ("NVIDIA Writers", "NVIDIA Writers"),
            ("Kogan Dev Blog", "Kogan Dev Blog"),
            ("Google for Developers", "Google for Developers"),
            ("Published by Spotify Engineering", "Spotify Engineering"),
            ("AI Engineer × The Pragmatic Engineer", "AI Engineer × The Pragmatic Engineer"),
            ("Jason Liu Podcast", "Jason Liu Podcast"),
        ],
    )
    def test_explicit_org_bylines_kept_and_flagged(
        self, raw: str, expected_name: str
    ) -> None:
        res = clean_author_span(raw)
        assert res.names == [expected_name]
        assert res.is_org_like is True
        assert is_org_like_name(expected_name) is True

    def test_mixed_org_and_people_not_flagged_pure_org(self) -> None:
        res = clean_author_span(
            "Google A2UI Team\n\nIdo Salomon MCP Apps Co-creator\n\nLiad Yosef MCP Apps Co-creator"
        )
        assert res.names == ["Google A2UI Team", "Ido Salomon", "Liad Yosef"]
        assert res.is_org_like is False
        assert is_org_like_name("Google A2UI Team") is True
        assert is_org_like_name("Ido Salomon") is False

    def test_personal_handles_and_mononyms_not_flagged_org(self) -> None:
        for raw, expected in [
            ("Surma", "Surma"),
            ("nickscheiblauer", "nickscheiblauer"),
            ("By amberwilsonla-blog", "amberwilsonla-blog"),
            ("Ana", "Ana"),
            ("brian m. carlson", "brian m. carlson"),
            ("Jen Person Developer Relations Engineer", "Jen Person"),
        ]:
            res = clean_author_span(raw)
            assert res.names == [expected]
            assert res.is_org_like is False


# ---------------------------------------------------------------------------
# 9. Unicode names, normalization keys, deduplication, and empty inputs
# ---------------------------------------------------------------------------


class TestUnicodeAndNormalizationKey:
    def test_unicode_names_preserved(self) -> None:
        assert parse_author_names(
            "Justina Bartulevičienė and Benediktas Kazanavičius"
        ) == ["Justina Bartulevičienė", "Benediktas Kazanavičius"]
        assert parse_author_names("Miguel Fernández\nSenior Platform Engineer") == [
            "Miguel Fernández"
        ]
        assert parse_author_names("Gülçin Yıldırım Jelínek") == [
            "Gülçin Yıldırım Jelínek"
        ]
        assert parse_author_names("Marko Ristić Software Engineer") == ["Marko Ristić"]
        assert parse_author_names("Przemysław Korzeniowski") == [
            "Przemysław Korzeniowski"
        ]
        assert parse_author_names("Simon Hørup Eskildsen (Co-founder & CEO)") == [
            "Simon Hørup Eskildsen"
        ]

    def test_normalize_author_key(self) -> None:
        assert normalize_author_key("Justina Bartulevičienė") == "justina bartuleviciene"
        assert (
            normalize_author_key("Justina Bartulevičienė", fold_accents=False)
            == "justina bartulevičienė"
        )
        assert normalize_author_key("Miguel Fernández") == normalize_author_key(
            "Miguel Fernandez"
        )
        assert normalize_author_key("Frederick O''Brien") == normalize_author_key(
            "Frederick O’Brien"
        )
        assert normalize_author_key("Thomas Kjær Aabo") == "thomas kjaer aabo"
        assert normalize_author_key("Przemysław Korzeniowski") == "przemyslaw korzeniowski"
        assert normalize_author_key("Gülçin Yıldırım Jelínek") == "gulcin yildirim jelinek"
        assert normalize_author_key("Simon Hørup Eskildsen") == "simon horup eskildsen"
        # Non-Latin scripts (e.g. Hangul) must NOT be decomposed by accent folding
        assert normalize_author_key("김태훈") == "김태훈"
        assert normalize_author_key("  Jean-Francois  Puget ") == "jean francois puget"
        assert normalize_author_key("") == ""

    def test_deduplication_and_empty_inputs(self) -> None:
        assert parse_author_names("Miguel Fernández\nMiguel Fernandez") == [
            "Miguel Fernández"
        ]
        assert parse_author_names("") == []
        assert parse_author_names("   \n\t  ") == []
        assert clean_author_span("17 min read | September 10, 2026").names == []
