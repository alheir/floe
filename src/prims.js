// Primitivas iCE40 como caja negra (texto Verilog que synth.js agrega siempre).
export default `
// Primitivas iCE40 como caja negra: Yosys no las aplana y sim.js les da comportamiento
// (SB_HFOSC, SB_LFOSC y SB_PLL40_* definen el clock, SB_GB lo pasa, SB_IO copia el pin, SB_RGBA_DRV
// prende el LED).
// Puertos y parámetros como en la librería de Lattice, para que los top_*.v compilen tal cual.
(* blackbox *)
module SB_HFOSC #(parameter CLKHF_DIV = "0b00") (
    input  CLKHFPU, CLKHFEN,
    input  TRIM0, TRIM1, TRIM2, TRIM3, TRIM4, TRIM5, TRIM6, TRIM7, TRIM8, TRIM9,
    output CLKHF
);
endmodule

(* blackbox *)
module SB_LFOSC (input CLKLFPU, CLKLFEN, output CLKLF);
endmodule

(* blackbox *)
module SB_GB (input USER_SIGNAL_TO_GLOBAL_BUFFER, output GLOBAL_BUFFER_OUTPUT);
endmodule

(* blackbox *)
module SB_PLL40_CORE #(
    parameter FEEDBACK_PATH = "SIMPLE", parameter DELAY_ADJUSTMENT_MODE_FEEDBACK = "FIXED",
    parameter DELAY_ADJUSTMENT_MODE_RELATIVE = "FIXED", parameter SHIFTREG_DIV_MODE = 1'b0,
    parameter FDA_FEEDBACK = 4'b0000, parameter FDA_RELATIVE = 4'b0000, parameter PLLOUT_SELECT = "GENCLK",
    parameter [3:0] DIVR = 4'b0000, parameter [6:0] DIVF = 7'b0000000, parameter [2:0] DIVQ = 3'b000,
    parameter [2:0] FILTER_RANGE = 3'b000, parameter ENABLE_ICEGATE = 1'b0,
    parameter TEST_MODE = 1'b0, parameter EXTERNAL_DIVIDE_FACTOR = 1
) (
    input  REFERENCECLK, EXTFEEDBACK, BYPASS, RESETB, LATCHINPUTVALUE, SDI, SCLK,
    input  [7:0] DYNAMICDELAY,
    output PLLOUTCORE, PLLOUTGLOBAL, LOCK, SDO
);
endmodule

(* blackbox *)
module SB_PLL40_PAD #(
    parameter FEEDBACK_PATH = "SIMPLE", parameter DELAY_ADJUSTMENT_MODE_FEEDBACK = "FIXED",
    parameter DELAY_ADJUSTMENT_MODE_RELATIVE = "FIXED", parameter SHIFTREG_DIV_MODE = 1'b0,
    parameter FDA_FEEDBACK = 4'b0000, parameter FDA_RELATIVE = 4'b0000, parameter PLLOUT_SELECT = "GENCLK",
    parameter [3:0] DIVR = 4'b0000, parameter [6:0] DIVF = 7'b0000000, parameter [2:0] DIVQ = 3'b000,
    parameter [2:0] FILTER_RANGE = 3'b000, parameter ENABLE_ICEGATE = 1'b0,
    parameter TEST_MODE = 1'b0, parameter EXTERNAL_DIVIDE_FACTOR = 1
) (
    input  PACKAGEPIN, EXTFEEDBACK, BYPASS, RESETB, LATCHINPUTVALUE, SDI, SCLK,
    input  [7:0] DYNAMICDELAY,
    output PLLOUTCORE, PLLOUTGLOBAL, LOCK, SDO
);
endmodule

(* blackbox *)
module SB_IO #(
    parameter [5:0] PIN_TYPE = 6'b000000,
    parameter [0:0] PULLUP = 1'b0,
    parameter [0:0] NEG_TRIGGER = 1'b0,
    parameter IO_STANDARD = "SB_LVCMOS"
) (
    inout  PACKAGE_PIN,
    input  LATCH_INPUT_VALUE, CLOCK_ENABLE, INPUT_CLK, OUTPUT_CLK, OUTPUT_ENABLE,
    input  D_OUT_0, D_OUT_1,
    output D_IN_0, D_IN_1
);
endmodule

(* blackbox *)
module SB_RGBA_DRV #(
    parameter CURRENT_MODE = "0b0",
    parameter RGB0_CURRENT = "0b000000",
    parameter RGB1_CURRENT = "0b000000",
    parameter RGB2_CURRENT = "0b000000"
) (
    input  CURREN, RGBLEDEN, RGB0PWM, RGB1PWM, RGB2PWM,
    output RGB0, RGB1, RGB2
);
endmodule
`;
