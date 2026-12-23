"""Unit tests for eng_universe.extraction.v2.author_text."""

from __future__ import annotations

import pytest

from eng_universe.extraction.v2.author_text import (
    CleanedAuthorSpan,
    clean_author_span,
    is_org_like_name,
    normalize_author_key,
)


class TestMultiAuthorSeparators:
    @pytest.mark.parametrize(
        ("raw", "segments", "expected", "by_prefix", "embedded_date"),
        [
            (
                "By Rittik Banik, Yunhao Cao, Steven De Gryze, Sean O'Byrne",
                None,
                ["Rittik Banik", "Yunhao Cao", "Steven De Gryze", "Sean O'Byrne"],
                True,
                False,
            ),
            (
                "Juan Miguel Cejuela,Zhiyuan Zheng, and Denzil Correa",
                None,
                ["Juan Miguel Cejuela", "Zhiyuan Zheng", "Denzil Correa"],
                False,
                False,
            ),
            (
                "Posted by Alex Evenson , Aleco Kastanos & Jeroen Nieboer on Friday, February 27, 2026",
                None,
                ["Alex Evenson", "Aleco Kastanos", "Jeroen Nieboer"],
                True,
                True,
            ),
            (
                "by Burke Libbey / Javier Moreno / River\n\nPublished on Sep 10, 2026",
                None,
                ["Burke Libbey", "Javier Moreno", "River"],
                True,
                True,
            ),
            (
                "Aug 1, 2018 • Jesse Brizzi • Lou Kratz",
                None,
                ["Jesse Brizzi", "Lou Kratz"],
                False,
                True,
            ),
            ("By: John Doe; Jane Smith", None, ["John Doe", "Jane Smith"], True, False),
            ("Tisho Mateev\n\nMirko Ortensi", None, ["Tisho Mateev", "Mirko Ortensi"], False, False),
            ("Karina Devadoss   Brian LaMattina", None, ["Karina Devadoss", "Brian LaMattina"], False, False),
            (
                "Richard MarmorsteinAustin Ray",
                ["Richard Marmorstein", "Austin Ray"],
                ["Richard Marmorstein", "Austin Ray"],
                False,
                False,
            ),
            (
                "By : Jose Santos , Mike Barry",
                ["By", ":", "Jose Santos", ",", "Mike Barry"],
                ["Jose Santos", "Mike Barry"],
                True,
                False,
            ),
        ],
    )
    def test_separators_and_dom_segments(
        self,
        raw: str,
        segments: list[str] | None,
        expected: list[str],
        by_prefix: bool,
        embedded_date: bool,
    ) -> None:
        res = clean_author_span(raw, segments=segments)
        assert res.names == expected
        assert res.had_by_prefix is by_prefix
        assert res.had_embedded_date is embedded_date


class TestPrefixesAndMissingSpace:
    @pytest.mark.parametrize(
        ("raw", "expected"),
        [
            ("BY Jacob Lube", ["Jacob Lube"]),
            ("By : Harrison Katz", ["Harrison Katz"]),
            ("Authors:Jane Doe, Bob Lee", ["Jane Doe", "Bob Lee"]),
            ("Written byAlice Smith", ["Alice Smith"]),
            ("ByJohn Doe", ["John Doe"]),
            ("// By Ilya Yakovlev • Aug 18, 2026", ["Ilya Yakovlev"]),
            ("— Daniel Abib", ["Daniel Abib"]),
            ("This article was written by Adam Jones and Conor Kelly.", ["Adam Jones", "Conor Kelly"]),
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

    def test_missing_space_concatenations_and_camelcase_preservation(self) -> None:
        assert clean_author_span("CJ EnrightWill KohFelix Zhang").names == [
            "CJ Enright",
            "Will Koh",
            "Felix Zhang",
        ]
        res = clean_author_span(
            "Swati ManochaOffice of the CISO Regional Lead (APAC)\n\n"
            "Bethany CarterSenior Manager - Trust and Assurance"
        )
        assert res.names == ["Swati Manocha", "Bethany Carter"]
        assert res.had_role_suffix is True

        # Preserve legitimate CamelCase surnames and East-Asian given names
        assert clean_author_span("By Yann LeCun, Nathan VanBenschoten (Chief Architect)").names == [
            "Yann LeCun",
            "Nathan VanBenschoten",
        ]
        assert clean_author_span("ZhongLi Shen, Greg MacWilliam").names == [
            "ZhongLi Shen",
            "Greg MacWilliam",
        ]


class TestRolesAffiliationsAndNicknames:
    def test_inline_newline_and_at_company_roles(self) -> None:
        assert clean_author_span("Bryan Cantrill\nCTO") == CleanedAuthorSpan(
            names=["Bryan Cantrill"], had_role_suffix=True
        )
        assert clean_author_span("Jarrod Ballou - Head of Brand Creative").names == ["Jarrod Ballou"]

        res = clean_author_span(
            "Matt Shu Member of Technical Staff @ Brain Co "
            "Joel Jensen BizOps @ Brain Co. Former VP @ Citadel, Bain"
        )
        assert res.names == ["Matt Shu", "Joel Jensen"]
        assert res.had_role_suffix is True
        assert res.had_handle is False

    def test_parenthetical_roles_vs_middle_nicknames(self) -> None:
        res = clean_author_span(
            "Published by Sebastian Ankargren (Senior Data Scientist), "
            "Joel Persson (Research Scientist, Computational Economics), and "
            "Mårten Schultzberg (Senior Manager/Staff Data Scientist)"
        )
        assert res.names == ["Sebastian Ankargren", "Joel Persson", "Mårten Schultzberg"]
        assert res.had_by_prefix is True
        assert res.had_role_suffix is True

        nick = clean_author_span("By Jackie (Jiaqi) Xu, Vaibhav (VB) Srivastav")
        assert nick.names == ["Jackie (Jiaqi) Xu", "Vaibhav (VB) Srivastav"]
        assert nick.had_role_suffix is False

    def test_comma_roles_affiliations_and_multi_card_segments(self) -> None:
        res = clean_author_span(
            "By Conner Swenberg, Coinbase, Amie Corso, Coinbase, and Simon Lacoursière, Shopify"
        )
        assert res.names == ["Conner Swenberg", "Amie Corso", "Simon Lacoursière"]
        assert res.had_role_suffix is True

        cards = clean_author_span(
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
        assert cards.names == ["Yufeng Guo", "Jonas Glombitza"]
        assert cards.had_role_suffix is True

        uncommad = clean_author_span("Bart Heideman Head of Product, Payouts, FX & Marketplaces")
        assert uncommad.names == ["Bart Heideman"]
        assert uncommad.had_role_suffix is True

    def test_overflow_counts_and_category_lines(self) -> None:
        assert clean_author_span("Hedi Zandi, Ben Sabic, and 1 other").names == [
            "Hedi Zandi",
            "Ben Sabic",
        ]
        res = clean_author_span(
            "Deepanshu Mehndiratta\n\nSenior Staff Engineer\n\nAlok Srivastava\n\nPrincipal Engineer\n\n1+"
        )
        assert res.names == ["Deepanshu Mehndiratta", "Alok Srivastava"]

        cat = clean_author_span("July 30th, 2026\n\nGeneral Development\n\nJacques Lucke")
        assert cat.names == ["Jacques Lucke"]
        assert cat.had_embedded_date is True
        assert cat.had_role_suffix is True


class TestDatesReadingTimesHandlesAndLinks:
    def test_embedded_dates_reading_times_and_press_datelines(self) -> None:
        res = clean_author_span(
            "Theo Julienne·@theojulienne\n\nNovember 21, 2019 | Updated March 22, 2020\n\n| 23 minutes"
        )
        assert res.names == ["Theo Julienne"]
        assert res.had_handle is True
        assert res.had_embedded_date is True
        assert res.had_reading_time is True

        rt = clean_author_span("Wilson Lin17 min read")
        assert rt.names == ["Wilson Lin"]
        assert rt.had_reading_time is True

        dateline = clean_author_span("LONDON, 22 September 2026 — Jane Doe")
        assert dateline.names == ["Jane Doe"]
        assert dateline.had_embedded_date is True

    def test_handles_bluesky_and_huggingface_segments(self) -> None:
        res1 = clean_author_span("Nick Van Wiggeren [ @ NickVanWig ] | September 10, 2026")
        assert res1.names == ["Nick Van Wiggeren"]
        assert res1.had_handle is True
        assert res1.had_embedded_date is True

        res2 = clean_author_span(
            "Author Name Thomas Ptacek @tqbf @tqbf Name Sam Ruby bsky:intertwingly.net bsky:intertwingly.net"
        )
        assert res2.names == ["Thomas Ptacek", "Sam Ruby"]
        assert res2.had_handle is True

        # HuggingFace cards: handle-only author kept, matching lowercase handle dropped
        hf = clean_author_span(
            "",
            segments=["xx", "tugot17", "LiquidAI", "Yuri Khrustalev", "ykhrustalev", "LiquidAI", "Lysandre", "lysandre"],
        )
        assert hf.names == ["tugot17", "Yuri Khrustalev", "Lysandre"]
        assert hf.had_handle is True
        assert hf.had_role_suffix is True

    def test_markdown_social_links_apostrophes_quotes_and_numerals(self) -> None:
        md = clean_author_span(
            "Posted by [Raunak choudhary] (https://www.linkedin.com/in/raunak-chowdhary-b49406b1)"
        )
        assert md.names == ["Raunak choudhary"]
        assert md.had_by_prefix is True

        assert clean_author_span("Frederick O''Brien").names == ["Frederick O'Brien"]
        assert clean_author_span("BY “Katie Nelson”").names == ["Katie Nelson"]
        assert clean_author_span("BY Lydell Newby III").names == ["Lydell Newby III"]

        co = clean_author_span(
            "This blog was co-authored by:\n\n"
            "Hammad Khalid, Senior Staff Developer (LinkedIn, X), and\n\n"
            "Hanying (Elsa) Huang, Staff Developer (LinkedIn)."
        )
        assert co.names == ["Hammad Khalid", "Hanying (Elsa) Huang"]
        assert co.had_by_prefix is True
        assert co.had_role_suffix is True
        assert co.had_secondary_credit is False


class TestSecondaryCredits:
    def test_thanks_and_contributions_clauses_stripped(self) -> None:
        res1 = clean_author_span(
            "Written by John Hughes. Special thanks to Alex Isken and Soyary Sunthorn for their contributions."
        )
        assert res1.names == ["John Hughes"]
        assert res1.had_by_prefix is True
        assert res1.had_secondary_credit is True

        res2 = clean_author_span(
            "Written by Anthropic's Applied AI team: Prithvi Rajasekaran and Jeremy Hadfield, "
            "with contributions from team members Rafi Ayub."
        )
        assert res2.names == ["Prithvi Rajasekaran", "Jeremy Hadfield"]
        assert res2.had_by_prefix is True
        assert res2.had_secondary_credit is True

    def test_reviewed_by_tech_editor_leadership_and_collaboration(self) -> None:
        res1 = clean_author_span("Written by Massimiliano Squire — Reviewed by Sam Rigg")
        assert res1.names == ["Massimiliano Squire"]
        assert res1.had_secondary_credit is True

        res2 = clean_author_span(
            "Anton Lovchikov\n\nHead of Design\n\nTravis Turner\n\nTech Editor"
        )
        assert res2.names == ["Anton Lovchikov"]
        assert res2.had_role_suffix is True
        assert res2.had_secondary_credit is True

        res3 = clean_author_span(
            "Authors : Marsan Ma, Nikhil Lopes\nLeadership: Iris Wang, Madhu Kurup"
        )
        assert res3.names == ["Marsan Ma", "Nikhil Lopes"]
        assert res3.had_secondary_credit is True

        res4 = clean_author_span("Kevin Lu in collaboration with others at Thinking Machines")
        assert res4.names == ["Kevin Lu"]
        assert res4.had_secondary_credit is True

        res5 = clean_author_span("Written by Jane Doe. Co-authored by John Smith.")
        assert res5.names == ["Jane Doe"]
        assert res5.had_secondary_credit is True


class TestAvatarInitials:
    def test_strips_avatar_initials_but_preserves_short_names(self) -> None:
        res = clean_author_span("LA\n\nLaura Abbott\nEngineer")
        assert res.names == ["Laura Abbott"]
        assert res.had_role_suffix is True
        assert clean_author_span("MDS by Max Da Silva").names == ["Max Da Silva"]
        assert clean_author_span("xx tugot17").names == ["tugot17"]

        assert clean_author_span("AJ Gerstenhaber and Kenny Johnson").names == [
            "AJ Gerstenhaber",
            "Kenny Johnson",
        ]
        assert clean_author_span("J. K. Rowling").names == ["J. K. Rowling"]
        assert clean_author_span("Raghavendra K M").names == ["Raghavendra K M"]
        assert clean_author_span("Simon L. & Tomas R.").names == ["Simon L.", "Tomas R."]


class TestBioTruncation:
    def test_bio_boxes_contributors_and_appositives(self) -> None:
        bio = clean_author_span(
            "About the author s\n\n/About the author s\n\n"
            "Jack Loughran\n\nJack Loughran is a Software Engineer on the Service Mesh team.\n\n"
            "Cara Mecozzi\n\nCara Mecozzi is a technical writer at Stripe.\n\n"
            "Modern Java at Stripe: Language upgrades as a service"
        )
        assert bio.names == ["Jack Loughran", "Cara Mecozzi"]
        assert bio.had_role_suffix is True

        contrib = clean_author_span(
            "Contributors\n\n"
            "Eric Poirier is a Technical Lead for Shopify’s HR Technology Team.\n\n"
            "Heitor Gama is a Data Scientist at Shopify."
        )
        assert contrib.names == ["Eric Poirier", "Heitor Gama"]
        assert contrib.had_by_prefix is True
        assert contrib.had_role_suffix is True

        rel = clean_author_span(
            "Written by Barry Zhang and Mahesh Murag, who all really like folders. "
            "Special thanks to the many others across Anthropic."
        )
        assert rel.names == ["Barry Zhang", "Mahesh Murag"]
        assert rel.had_secondary_credit is True


class TestOrgAndTeamBylines:
    @pytest.mark.parametrize(
        ("raw", "expected_name"),
        [
            ("by Shopify Engineering\n\nPublished on Jan 11, 2012", "Shopify Engineering"),
            ("// By Dropbox Team • Sep 23, 2026", "Dropbox Team"),
            ("The ClickStack Team", "The ClickStack Team"),
            ("[GitLab]", "GitLab"),
            ("Streamhouse Working Group", "Streamhouse Working Group"),
            ("NVIDIA Writers", "NVIDIA Writers"),
            ("AI Engineer × The Pragmatic Engineer", "AI Engineer × The Pragmatic Engineer"),
            ("Jason Liu Podcast", "Jason Liu Podcast"),
        ],
    )
    def test_explicit_org_bylines_kept_and_flagged(self, raw: str, expected_name: str) -> None:
        res = clean_author_span(raw)
        assert res.names == [expected_name]
        assert res.is_org_like is True
        assert is_org_like_name(expected_name) is True

    def test_mixed_org_and_personal_handles(self) -> None:
        mixed = clean_author_span(
            "Google A2UI Team\n\nIdo Salomon MCP Apps Co-creator\n\nLiad Yosef MCP Apps Co-creator"
        )
        assert mixed.names == ["Google A2UI Team", "Ido Salomon", "Liad Yosef"]
        assert mixed.is_org_like is False
        assert is_org_like_name("Google A2UI Team") is True
        assert is_org_like_name("Ido Salomon") is False

        for raw, expected in [
            ("Surma", "Surma"),
            ("By amberwilsonla-blog", "amberwilsonla-blog"),
            ("Jen Person Developer Relations Engineer", "Jen Person"),
        ]:
            res = clean_author_span(raw)
            assert res.names == [expected]
            assert res.is_org_like is False


class TestUnicodeAndNormalizationKey:
    def test_unicode_normalization_dedup_and_empty(self) -> None:
        assert clean_author_span("Simon Hørup Eskildsen (Co-founder & CEO)").names == [
            "Simon Hørup Eskildsen"
        ]
        assert normalize_author_key("Justina Bartulevičienė") == "justina bartuleviciene"
        assert normalize_author_key("Justina Bartulevičienė", fold_accents=False) == "justina bartulevičienė"
        assert normalize_author_key("Frederick O''Brien") == normalize_author_key("Frederick O’Brien")
        assert normalize_author_key("Thomas Kjær Aabo") == "thomas kjaer aabo"
        assert normalize_author_key("Przemysław Korzeniowski") == "przemyslaw korzeniowski"
        assert normalize_author_key("Gülçin Yıldırım Jelínek") == "gulcin yildirim jelinek"
        assert normalize_author_key("Simon Hørup Eskildsen") == "simon horup eskildsen"
        # Non-Latin scripts (e.g. Hangul) must NOT be decomposed by accent folding
        assert normalize_author_key("김태훈") == "김태훈"
        assert normalize_author_key("  Jean-Francois  Puget ") == "jean francois puget"
        assert normalize_author_key("") == ""

        assert clean_author_span("Miguel Fernández\nMiguel Fernandez").names == ["Miguel Fernández"]
        assert clean_author_span("").names == []
        assert clean_author_span("17 min read | September 10, 2026").names == []
